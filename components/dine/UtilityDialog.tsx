"use client";

import { Gift, Wifi } from "lucide-react";
import { Modal } from "./Modal";
import { ShareBillInvite } from "./ShareBillInvite";
import { SpiceQuiz } from "./SpiceQuiz";
import type { Utility } from "./constants";
import type { Dining } from "./useDining";

const TITLES: Record<Utility, string> = {
  wifi: "Stay a little connected.",
  rewards: "A little thank you.",
  games: "Good company. Friendly competition.",
  quiz: "Spice Quiz",
  party: "Share your table’s bill.",
};

export function UtilityDialog({ dining }: { dining: Dining }) {
  const {
    board,
    busy,
    error,
    game,
    gameCode,
    gameMode,
    localWinner,
    mark: markSquare,
    newLocalGame,
    playGame,
    setError,
    setGameCode,
    setGameMode,
    setTableOpen,
    setToast,
    setUtility,
    state,
    token,
    turn,
    utility,
  } = dining;
  return (
    <Modal
      title={
        TITLES[utility ?? "games"]
      }
      onClose={() => setUtility(null)}
    >
      {utility === "party" ? (
        <ShareBillInvite token={token} party={state?.party ? state.session.role : null} />
      ) : utility === "quiz" ? (
        <SpiceQuiz token={token} />
      ) : utility === "wifi" ? (
        <div className="dine-utility">
          <Wifi size={42} strokeWidth={1} />
          {state?.wifi.network ? (
            <>
              <p>Network</p>
              <strong>{state.wifi.network}</strong>
              <p>Password</p>
              <code>{state.wifi.password ?? "Ask the team"}</code>
              <button
                className="dine-outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(state?.wifi.password ?? "");
                    setToast("Wi-Fi password copied.");
                  } catch {
                    setError("Could not copy. Please select and copy the password shown above.");
                  }
                }}
              >
                Copy Wi-Fi password
              </button>
            </>
          ) : (
            <>
              <h3>Ask the team for Wi-Fi.</h3>
              <p>The restaurant’s network details haven’t been configured for this installation.</p>
            </>
          )}
        </div>
      ) : utility === "rewards" ? (
        <div className="dine-utility">
          <Gift size={42} strokeWidth={1} />
          <strong className="dine-points">
            {state?.rewards.walletPoints ?? 0}
          </strong>
          <h3>Your device rewards wallet</h3>
          <p>
            Earn 1 point for each ₹100 of settled food per visit. Your wallet keeps points across visits on
            this device; clearing browser storage loses access. These evaluation points cannot be redeemed at
            Orchid Restaurant. Shared-bill visit points go to the host’s wallet.
          </p>
        </div>
      ) : (
        <div className="dine-games">
          <div className="dine-game-switch">
            <button className={gameMode === "local" ? "active" : ""} onClick={() => setGameMode("local")}>
              At this table
            </button>
            <button className={gameMode === "online" ? "active" : ""} onClick={() => setGameMode("online")}>
              With another table
            </button>
          </div>
          <h3>Noughts &amp; crosses</h3>
          {gameMode === "local" ? (
            <>
              <p>
                {localWinner
                  ? localWinner === "draw"
                    ? "An evenly matched table. It’s a draw!"
                    : `${localWinner} wins. Time for a rematch?`
                  : `Pass the phone. ${turn} goes next.`}
              </p>
              <div className="dine-game-board">
                {board.map((mark, index) => (
                  <button
                    key={index}
                    aria-label={`Square ${index + 1}${mark ? `, ${mark}` : ", empty"}`}
                    disabled={!!mark || !!localWinner}
                    onClick={() => markSquare(index)}
                  >
                    {mark}
                  </button>
                ))}
              </div>
              <button
                className="dine-outline dine-full"
                onClick={newLocalGame}
              >
                New game
              </button>
            </>
          ) : token ? (
            <>
              {game ? (
                <>
                  <div className="dine-game-code">
                    {"Invite code "}
                    <strong>{game.code}</strong>
                  </div>
                  <p>
                    {"You play "}
                    {game.marker}
                    {". "}
                    {game.winner
                      ? game.winner === "draw"
                        ? "It’s a draw!"
                        : `${game.winner} wins!`
                      : game.joined
                        ? `${game.currentPlayer}’s turn`
                        : "Waiting for the other table to join."}
                  </p>
                  <div className="dine-game-board">
                    {game.board.map((mark, index) => (
                      <button
                        key={index}
                        disabled={
                          !!mark ||
                          !!game.winner ||
                          !game.joined ||
                          busy === "game" ||
                          game.currentPlayer !== game.marker
                        }
                        aria-label={`Square ${index + 1}${mark ? `, ${mark}` : ", empty"}`}
                        onClick={() =>
                          void playGame("move", {
                            code: game.code,
                            cell: index,
                          })
                        }
                      >
                        {mark}
                      </button>
                    ))}
                  </div>
                  <p className="dine-small">
                    Moves sync across tables every 3 seconds. Share this code with another table using this
                    installation.
                  </p>
                  <button
                    className="dine-outline dine-full"
                    disabled={busy === "game" || game.marker !== "X"}
                    onClick={() =>
                      void playGame("reset", {
                        code: game.code,
                      })
                    }
                  >
                    Start a rematch
                  </button>
                  <button
                    className="dine-text-button"
                    disabled={busy === "game"}
                    onClick={() => void playGame("create")}
                  >
                    Create a new game
                  </button>
                </>
              ) : (
                <>
                  <p>Create a game and share the code, or join another table.</p>
                  <button
                    className="dine-primary dine-full"
                    onClick={() => void playGame("create")}
                    disabled={busy === "game"}
                  >
                    Create a table game
                  </button>
                  <label className="dine-field">
                    Game code
                    <input
                      value={gameCode}
                      maxLength={12}
                      onChange={(event) => setGameCode(event.target.value.toUpperCase())}
                      placeholder="Enter the other table’s code"
                    />
                  </label>
                  <button
                    className="dine-outline dine-full"
                    disabled={!gameCode.trim() || busy === "game"}
                    onClick={() =>
                      void playGame("join", {
                        code: gameCode.trim(),
                      })
                    }
                  >
                    Join game
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <p>Take a seat to invite another table to a game.</p>
              <button
                className="dine-primary"
                onClick={() => {
                  setUtility(null);
                  setTableOpen(true);
                }}
              >
                Choose a table
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="dine-inline-error">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
