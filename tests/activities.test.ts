import { describe, expect, it } from "vitest";
import { winnerOf } from "../lib/server/games";
import { QUIZ_QUESTIONS } from "../lib/server/quiz-questions";
import { Installation } from "./harness";

describe("noughts and crosses (09.3)", () => {
  it("finds wins, draws and unfinished boards", () => {
    expect([winnerOf("XXX-O-O--"), winnerOf("O--O--O--"), winnerOf("XOXXOOOXX"), winnerOf("X--------")]).toEqual(["X", "O", "draw", null]);
  });

  it("plays across two tables with turns, occupied squares, a win and a rematch", async () => {
    const site = new Installation({ seed: false });
    const [host, rival, stranger] = [await site.guest(1), await site.guest(2), await site.guest(3)];
    const { game } = await host.ok("game", { operation: "create" });
    const move = (browser: typeof host, cell: number) => browser.post("game", { operation: "move", code: game.code, cell });
    expect((await move(host, 0)).body.code).toBe("waiting");
    expect((await stranger.post("game", { operation: "join", code: "NOPE22" })).status).toBe(404);
    expect((await rival.ok("game", { operation: "join", code: game.code.toLowerCase() })).game.marker).toBe("O");
    expect((await stranger.post("game", { operation: "join", code: game.code })).status).toBe(404);
    expect((await move(rival, 0)).body.code).toBe("not_your_turn");
    expect((await move(stranger, 0)).status).toBe(404);
    await move(host, 0);
    expect((await move(rival, 0)).body.code).toBe("square_taken");
    for (const [browser, cell] of [[rival, 3], [host, 1], [rival, 4], [host, 2]] as const) expect((await move(browser, cell)).status).toBe(200);
    expect((await rival.read("game")).game.winner).toBe("X");
    expect((await move(rival, 8)).body.code).toBe("game_over");
    expect((await rival.post("game", { operation: "reset", code: game.code })).status).toBe(403);
    expect((await host.ok("game", { operation: "reset", code: game.code })).game.board).toEqual(Array(9).fill(null));
    expect((await site.browser().post("game", { operation: "create" })).status).toBe(401);
  });

  it("fills the board to a draw, and survives an ignored invitation and an opponent who leaves", async () => {
    const site = new Installation({ seed: false });
    const [host, rival] = [await site.guest(1), await site.guest(2)];
    const move = (browser: typeof host, code: string, cell: number) => browser.post("game", { operation: "move", code, cell });
    // Nobody answers the first invitation, so the host simply starts another one.
    const ignored = (await host.ok("game", { operation: "create" })).game.code;
    const { code } = (await host.ok("game", { operation: "create" })).game;
    expect(code).not.toBe(ignored);
    await rival.ok("game", { operation: "join", code });
    for (const [browser, cell] of [[host, 0], [rival, 1], [host, 2], [rival, 4], [host, 3], [rival, 5], [host, 7], [rival, 6], [host, 8]] as const)
      expect((await move(browser, code, cell)).status).toBe(200);
    expect((await rival.read("game")).game.winner).toBe("draw");
    await host.ok("game", { operation: "reset", code });
    await move(host, code, 0);
    // The other table leaves in the middle of the rematch.
    const staff = await site.staff();
    await staff.ok("resetTable", { sessionId: (await rival.read("state")).session.id });
    expect((await move(rival, code, 1)).status).toBe(401);
    expect((await host.read("game")).game.winner).toBeNull();
    expect((await host.ok("game", { operation: "create" })).game.code).not.toBe(code);
  });
});

describe("Spice Quiz (09.4)", () => {
  it("scores each answer once and shows both diners the same result", async () => {
    expect(new Set(QUIZ_QUESTIONS.map((question) => question.id)).size).toBe(QUIZ_QUESTIONS.length);
    const site = new Installation({ seed: false });
    const [host, rival] = [await site.guest(1), await site.guest(2)];
    const { quiz } = await host.ok("quiz", { operation: "create" });
    expect(quiz.question).toBeNull();
    await rival.ok("quiz", { operation: "join", code: quiz.code });
    for (let round = 1; round <= 5; round++) {
      const { question } = (await host.read("quiz")).quiz;
      const answer = QUIZ_QUESTIONS.find((entry) => entry.text === question.text)!.answer;
      const mine = await host.ok("quiz", { operation: "answer", code: quiz.code, round, answer });
      expect([mine.quiz.answered, mine.quiz.scores.host]).toEqual([true, round - 1]);
      await host.ok("quiz", { operation: "answer", code: quiz.code, round, answer: (answer + 1) % 4 });
      expect(JSON.stringify((await rival.read("quiz")).quiz)).not.toContain("explanation\":\"" + QUIZ_QUESTIONS.find((entry) => entry.text === question.text)!.explanation);
      await rival.ok("quiz", { operation: "answer", code: quiz.code, round, answer: (answer + 1) % 4 });
    }
    const [a, b] = [(await host.read("quiz")).quiz, (await rival.read("quiz")).quiz];
    expect(a).toMatchObject({ finished: true, scores: { host: 5, guest: 0 }, host: true });
    expect(b).toMatchObject({ finished: true, scores: { host: 5, guest: 0 }, host: false });
    expect((await host.post("quiz", { operation: "answer", code: quiz.code, round: 5, answer: 0 })).status).toBe(409);
  });
});
