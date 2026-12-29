import type { Game, Marker, Quiz } from "../shared/types";
import { AppError, type Context, isUniqueViolation, rows } from "./context";
import { newCode } from "./crypto";
import { type Guest, requireGuest } from "./guests";
import { type Input, integer, oneOf, text } from "./input";
import { limit } from "./limits";
import { QUIZ_QUESTIONS } from "./quiz-questions";

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]] as const;

export function winnerOf(board: string): "X" | "O" | "draw" | null {
  for (const [a, b, c] of LINES)
    if (board[a] !== "-" && board[a] === board[b] && board[a] === board[c]) return board[a] as "X" | "O";
  return board.includes("-") ? null : "draw";
}

interface GameRow {
  code: string;
  x_member: string;
  o_member: string | null;
  board: string;
  current: "X" | "O";
  winner: Game["winner"];
  revision: number;
}

const publicGame = (game: GameRow, memberId: string): Game => ({
  code: game.code,
  marker: game.x_member === memberId ? "X" : "O",
  board: [...game.board].map((mark) => (mark === "-" ? null : (mark as Marker))),
  joined: game.o_member !== null,
  currentPlayer: game.current,
  winner: game.winner,
});

/** Retries with a new code if the short one is already taken. */
async function withCode(create: (code: string) => Promise<unknown>) {
  for (let attempt = 0; ; attempt++) {
    const code = newCode(6);
    try {
      await create(code);
      return code;
    } catch (error) {
      if (!isUniqueViolation(error) || attempt === 4) throw error;
    }
  }
}

const findGame = (ctx: Context, code: string) =>
  ctx.db.prepare("SELECT * FROM games WHERE code = ?").bind(code).first<GameRow>();

export async function currentGame(ctx: Context) {
  const { memberId } = await requireGuest(ctx);
  const game = await ctx.db
    .prepare("SELECT * FROM games WHERE x_member = ?1 OR o_member = ?1 ORDER BY updated_at DESC, code LIMIT 1")
    .bind(memberId)
    .first<GameRow>();
  return { game: game ? publicGame(game, memberId) : null };
}

export async function playGame(ctx: Context, input: Input) {
  const { memberId } = await requireGuest(ctx);
  const operation = oneOf(input, "operation", ["create", "join", "move", "reset"] as const, "Game action");
  await limit(ctx, `game:${memberId}`, 120, 60);
  if (operation === "create") {
    const code = await withCode((value) =>
      ctx.db.prepare("INSERT INTO games (code, x_member, created_at, updated_at) VALUES (?, ?, ?, ?)").bind(value, memberId, ctx.now, ctx.now).run(),
    );
    return { game: publicGame((await findGame(ctx, code))!, memberId) };
  }
  const code = text(input, "code", { min: 1, max: 12, label: "Game code" }).toUpperCase();
  if (operation === "join") {
    await limit(ctx, `game-join:${memberId}`, 15, 600);
    const joined = await ctx.db
      .prepare("UPDATE games SET o_member = ?, updated_at = ? WHERE code = ? AND o_member IS NULL AND x_member <> ? AND created_at > ?")
      .bind(memberId, ctx.now, code, memberId, ctx.now - 24 * 3600 * 1000)
      .run();
    const game = await findGame(ctx, code);
    if (joined.meta.changes !== 1 && game?.o_member !== memberId)
      throw new AppError(404, "game_not_found", "That game code is not open to join. Ask the other table for a new one.");
    return { game: publicGame(game!, memberId) };
  }
  const game = await findGame(ctx, code);
  if (!game || (game.x_member !== memberId && game.o_member !== memberId))
    throw new AppError(404, "game_not_found", "That game could not be found.");
  if (operation === "reset") {
    if (game.x_member !== memberId) throw new AppError(403, "not_your_game", "The player who started the game can reset it.");
    await ctx.db
      .prepare("UPDATE games SET board = '---------', current = 'X', winner = NULL, revision = revision + 1, updated_at = ? WHERE code = ?")
      .bind(ctx.now, code)
      .run();
    return { game: publicGame((await findGame(ctx, code))!, memberId) };
  }
  const cell = integer(input, "cell", { min: 0, max: 8, label: "Square" });
  const marker = game.x_member === memberId ? "X" : "O";
  if (!game.o_member) throw new AppError(409, "waiting", "Wait for the other table to join.");
  if (game.winner) throw new AppError(409, "game_over", "This game is finished. Start a rematch.");
  if (game.current !== marker) throw new AppError(409, "not_your_turn", "It is the other table’s turn.");
  if (game.board[cell] !== "-") throw new AppError(409, "square_taken", "That square is already taken.");
  const board = game.board.slice(0, cell) + marker + game.board.slice(cell + 1);
  const moved = await ctx.db
    .prepare("UPDATE games SET board = ?, current = ?, winner = ?, revision = revision + 1, updated_at = ? WHERE code = ? AND revision = ?")
    .bind(board, marker === "X" ? "O" : "X", winnerOf(board), ctx.now, code, game.revision)
    .run();
  if (moved.meta.changes !== 1) throw new AppError(409, "game_moved_on", "The game has moved on. Try again.");
  return { game: publicGame((await findGame(ctx, code))!, memberId) };
}

const ROUNDS = 5;
interface QuizRow {
  code: string;
  host_member: string;
  guest_member: string | null;
  questions: string;
}
interface AnswerRow {
  round: number;
  player: "host" | "guest";
  answer: number;
  correct: number;
}

/** A round counts once both guests have answered, so neither can see the other's answer early. */
async function publicQuiz(ctx: Context, quiz: QuizRow, memberId: string): Promise<Quiz> {
  const answers = await rows<AnswerRow>(ctx.db.prepare("SELECT * FROM quiz_answers WHERE code = ?").bind(quiz.code));
  const questions = (JSON.parse(quiz.questions) as string[]).map((id) => QUIZ_QUESTIONS.find((entry) => entry.id === id)!);
  let closed = 0;
  while (closed < ROUNDS && answers.filter((entry) => entry.round === closed + 1).length === 2) closed++;
  const player = quiz.host_member === memberId ? "host" : "guest";
  const score = (who: string) =>
    answers.filter((entry) => entry.player === who && entry.round <= closed).reduce((sum, entry) => sum + entry.correct, 0);
  const finished = closed === ROUNDS;
  const last = closed ? questions[closed - 1]! : null;
  const question = finished ? null : questions[closed]!;
  return {
    code: quiz.code,
    host: player === "host",
    joined: quiz.guest_member !== null,
    finished,
    round: Math.min(closed + 1, ROUNDS),
    totalRounds: ROUNDS,
    scores: { host: score("host"), guest: score("guest") },
    last: last ? { correct: last.options[last.answer]!, explanation: last.explanation } : null,
    question: question && quiz.guest_member ? { text: question.text, options: question.options } : null,
    answered: answers.some((entry) => entry.player === player && entry.round === closed + 1),
  };
}

const latestQuiz = (ctx: Context, guest: Guest) =>
  ctx.db
    .prepare("SELECT * FROM quizzes WHERE host_member = ?1 OR guest_member = ?1 ORDER BY updated_at DESC, code LIMIT 1")
    .bind(guest.memberId)
    .first<QuizRow>();

export async function currentQuiz(ctx: Context) {
  const guest = await requireGuest(ctx);
  const quiz = await latestQuiz(ctx, guest);
  return { quiz: quiz ? await publicQuiz(ctx, quiz, guest.memberId) : null };
}

export async function playQuiz(ctx: Context, input: Input) {
  const guest = await requireGuest(ctx);
  const { memberId } = guest;
  const operation = oneOf(input, "operation", ["create", "join", "answer"] as const, "Quiz action");
  await limit(ctx, `quiz:${memberId}`, 60, 60);
  const find = (code: string) => ctx.db.prepare("SELECT * FROM quizzes WHERE code = ?").bind(code).first<QuizRow>();
  if (operation === "create") {
    const pool = [...QUIZ_QUESTIONS];
    const chosen = Array.from({ length: ROUNDS }, () => {
      const index = crypto.getRandomValues(new Uint32Array(1))[0]! % pool.length;
      return pool.splice(index, 1)[0]!.id;
    });
    const code = await withCode((value) =>
      ctx.db.prepare("INSERT INTO quizzes (code, host_member, questions, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(value, memberId, JSON.stringify(chosen), ctx.now, ctx.now).run(),
    );
    return { quiz: await publicQuiz(ctx, (await find(code))!, memberId) };
  }
  if (operation === "join") {
    await limit(ctx, `quiz-join:${memberId}`, 15, 600);
    const code = text(input, "code", { min: 6, max: 6, label: "Quiz code" }).toUpperCase();
    const joined = await ctx.db
      .prepare("UPDATE quizzes SET guest_member = ?, updated_at = ? WHERE code = ? AND guest_member IS NULL AND host_member <> ? AND created_at > ?")
      .bind(memberId, ctx.now, code, memberId, ctx.now - 24 * 3600 * 1000)
      .run();
    const quiz = await find(code);
    if (joined.meta.changes !== 1 && quiz?.guest_member !== memberId)
      throw new AppError(404, "quiz_not_found", "That quiz code is not open to join. Ask for a new one.");
    return { quiz: await publicQuiz(ctx, quiz!, memberId) };
  }
  const quiz = input.code ? await find(text(input, "code", { max: 6, label: "Quiz code" })) : await latestQuiz(ctx, guest);
  if (!quiz || (quiz.host_member !== memberId && quiz.guest_member !== memberId))
    throw new AppError(404, "quiz_not_found", "That quiz could not be found.");
  const state = await publicQuiz(ctx, quiz, memberId);
  const round = integer(input, "round", { min: 1, max: ROUNDS, label: "Round" });
  const answer = integer(input, "answer", { min: 0, max: 3, label: "Answer" });
  if (!state.joined) throw new AppError(409, "waiting", "Wait for the other diner to join.");
  if (state.finished || round !== state.round) throw new AppError(409, "round_closed", "That question is already closed.");
  const question = QUIZ_QUESTIONS.find((entry) => entry.id === (JSON.parse(quiz.questions) as string[])[round - 1])!;
  // The first answer stands. A second one for the same round is ignored.
  await ctx.db.batch([
    ctx.db
      .prepare("INSERT OR IGNORE INTO quiz_answers (code, round, player, answer, correct) VALUES (?, ?, ?, ?, ?)")
      .bind(quiz.code, round, state.host ? "host" : "guest", answer, answer === question.answer ? 1 : 0),
    ctx.db.prepare("UPDATE quizzes SET updated_at = ? WHERE code = ?").bind(ctx.now, quiz.code),
  ]);
  return { quiz: await publicQuiz(ctx, quiz, memberId) };
}
