"use client";

import { useEffect, useState } from "react";
import { guestApi } from "@/lib/client/api";
import type { Board, Game, Marker } from "@/lib/shared/types";
import { emptyBoard } from "./constants";

const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
] as const;

export function boardWinner(board: Board): Marker | "draw" | null {
  for (const [a, b, c] of LINES) {
    const mark = board[a];
    if (mark && mark === board[b] && mark === board[c]) return mark;
  }
  return board.every(Boolean) ? "draw" : null;
}

/** Noughts and crosses: pass-the-phone on this device, or against another table. */
export function useTableGame(token: string, watching: boolean) {
  const [gameMode, setGameMode] = useState<"local" | "online">("local");
  const [board, setBoard] = useState(emptyBoard);
  const [turn, setTurn] = useState<Marker>("X");
  const [game, setGame] = useState<Game | null>(null);
  const [gameCode, setGameCode] = useState("");

  const online = watching && gameMode === "online" && token !== "";
  useEffect(() => {
    if (!online) return;
    let active = true;
    const load = async () => {
      try {
        const result = await guestApi<{ game: Game | null }>(token, "game");
        if (active && result.game) setGame(result.game);
      } catch {
        // The next poll tries again.
      }
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [online, token]);

  const mark = (square: number) => {
    setBoard((current) => current.map((value, index) => (index === square ? turn : value)));
    setTurn(turn === "X" ? "O" : "X");
  };
  const newLocalGame = () => {
    setBoard(emptyBoard());
    setTurn("X");
  };
  const resetGames = () => {
    newLocalGame();
    setGame(null);
  };

  return {
    board,
    game,
    gameCode,
    gameMode,
    localWinner: boardWinner(board),
    mark,
    newLocalGame,
    resetGames,
    setGame,
    setGameCode,
    setGameMode,
    turn,
  };
}
