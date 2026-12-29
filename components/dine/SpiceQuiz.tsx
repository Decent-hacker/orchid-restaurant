"use client";

import { useCallback, useEffect, useState } from "react";
import { errorMessage, guestApi } from "@/lib/client/api";
import type { Quiz } from "@/lib/shared/types";

export function SpiceQuiz({ token }: { token: string }) {
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const { quiz: latest } = await guestApi<{ quiz: Quiz | null }>(token, "quiz");
      setQuiz(latest);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, [token]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);
  async function play(operation: "create" | "join" | "answer", details: Record<string, unknown> = {}) {
    setBusy(true);
    setError("");
    try {
      const { quiz: latest } = await guestApi<{ quiz: Quiz }>(token, "quiz", { operation, ...details });
      setQuiz(latest);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="dine-quiz">
      <span className="dine-eyebrow">WHILE YOU WAIT</span>
      <h3>Spice Quiz</h3>
      <p>Five food questions. Invite a diner from another table and compare your scores.</p>
      {token ? (
        quiz ? (
          <>
            <div className="dine-game-code">
              {"Quiz invite code "}
              <strong>{quiz.code}</strong>
            </div>
            <p>
              {"You play as "}
              {quiz.host ? "Host" : "Guest"}
              {". "}
              {quiz.joined
                ? quiz.finished
                  ? "Quiz complete."
                  : `Round ${quiz.round} of ${quiz.totalRounds}`
                : "Share the code with another diner."}
            </p>
            <div className="dine-quiz-score">
              <span>
                Host<strong>{quiz.scores.host}</strong>
              </span>
              <span>
                Guest<strong>{quiz.scores.guest}</strong>
              </span>
            </div>
            {quiz.last && (
              <div className="dine-quiz-result">
                <strong>
                  {"Previous answer: "}
                  {quiz.last.correct}
                </strong>
                <p>{quiz.last.explanation}</p>
              </div>
            )}
            {quiz.finished ? (
              <h4>
                {quiz.scores.host === quiz.scores.guest
                  ? "An evenly matched table. It’s a draw!"
                  : `${quiz.scores.host > quiz.scores.guest ? "Host" : "Guest"} wins!`}
              </h4>
            ) : quiz.joined && quiz.question ? (
              <>
                <h4>{quiz.question.text}</h4>
                {quiz.answered ? (
                  <p role="status">Answer saved. Waiting for the other diner.</p>
                ) : (
                  <div className="dine-quiz-options">
                    {quiz.question.options.map((option, index) => (
                      <button
                        key={option}
                        className="dine-outline"
                        disabled={busy}
                        onClick={() =>
                          void play("answer", { code: quiz.code, answer: index, round: quiz.round })
                        }
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : null}
            <button className="dine-text-button" disabled={busy} onClick={() => void play("create")}>
              Start a new quiz
            </button>
          </>
        ) : (
          <>
            <button className="dine-primary dine-full" disabled={busy} onClick={() => void play("create")}>
              Create a quiz
            </button>
            <label className="dine-field">
              Quiz invite code
              <input
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
              />
            </label>
            <button
              className="dine-outline dine-full"
              disabled={busy || code.length !== 6}
              onClick={() =>
                void play("join", {
                  code,
                })
              }
            >
              Join quiz
            </button>
          </>
        )
      ) : (
        <p>Choose a table first to start a quiz.</p>
      )}
      {error && (
        <p role="alert" className="dine-inline-error">
          {error}
        </p>
      )}
    </section>
  );
}
