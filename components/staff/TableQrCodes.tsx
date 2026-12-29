"use client";

import { ExternalLink, Printer, QrCode } from "lucide-react";
import { useEffect, useState } from "react";
import { TABLE_COUNT, tableLink, TABLES } from "@/lib/shared/tables";
import type { StaffAction } from "./parts";

const QR_STYLE = {
  width: 240,
  margin: 2,
  color: { dark: "#4e1521", light: "#ffffff" },
  errorCorrectionLevel: "M",
} as const;

export function TableQrCodes({ codes: secrets, busy, onAction }: { codes: Record<number, string>; busy: string; onAction: StaffAction }) {
  // The desk reads these again every few seconds. The pictures are drawn again only when a code really changed.
  const links = TABLES.map((table) => tableLink(table, secrets[table] ?? "")).join(" ");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState<number | null>(null);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const site = window.location.origin;
    let active = true;
    const draw = async () => {
      const { default: QRCode } = await import("qrcode");
      return Promise.all(
        links.split(" ").map(async (link, index) => [TABLES[index]!, await QRCode.toDataURL(site + link, QR_STYLE)] as const),
      );
    };
    draw()
      .then((drawn) => {
        if (!active) return;
        setCodes(Object.fromEntries(drawn));
        setError("");
      })
      .catch(() => {
        if (active) setError("QR codes could not be generated. Retry or use the table links below.");
      })
      .finally(() => {
        if (active) setOrigin(site);
      });
    return () => {
      active = false;
    };
  }, [attempt, links]);
  return (
    <section className="staff-qr-section">
      <div className="staff-section-heading">
        <div>
          <h2>A warm welcome at every table</h2>
          <p>Print a card for each table. Scanning opens the correct dine-in menu.</p>
        </div>
        <button
          className="staff-secondary"
          disabled={Object.keys(codes).length !== TABLE_COUNT}
          onClick={() => window.print()}
        >
          <Printer size={17} />
          {" Print table cards"}
        </button>
      </div>
      <p className="staff-qr-note">
        These codes open this private evaluation site. They are not ready for use in the live restaurant.
      </p>
      {error && (
        <div className="staff-alert" role="alert">
          <span>{error}</span>
          <button
            className="staff-secondary"
            onClick={() => {
              setError("");
              setAttempt((current) => current + 1);
            }}
          >
            Retry QR generation
          </button>
        </div>
      )}
      <div className="staff-qr-grid">
        {TABLES.map((entry) => (
          <article key={entry} className="staff-qr-card">
            <span className="staff-qr-brand">ORCHID</span>
            <p className="staff-eyebrow">A SEAT AT OUR TABLE</p>
            {codes[entry] ? (
              <>
                {" "}
                <img src={codes[entry]} width={180} height={180} alt={`QR code for table ${entry}`} />
              </>
            ) : (
              <div className="staff-qr-placeholder">
                <QrCode size={54} />
                <span>{error ? "QR code unavailable" : "Preparing QR code…"}</span>
              </div>
            )}
            <h3>
              {"Table "}
              {entry}
            </h3>
            <p>Scan, explore &amp; enjoy.</p>
            <p>{`Can’t scan? Table code ${(secrets[entry] ?? "").replace(/(.{4})/, "$1 ")}`}</p>
            <a href={tableLink(entry, secrets[entry] ?? "")} target="_blank" rel="noreferrer">
              {"Open table menu "}
              <ExternalLink size={14} />
            </a>
            <button
              className="staff-text-button"
              disabled={!origin}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(origin + tableLink(entry, secrets[entry] ?? ""));
                  setCopied(entry);
                  setTimeout(() => setCopied(null), 2500);
                } catch {
                  window.prompt("Copy this table link", origin + tableLink(entry, secrets[entry] ?? ""));
                }
              }}
            >
              {copied === entry ? "Link copied" : "Copy table link"}
            </button>
            <button
              className="staff-text-button"
              disabled={!!busy}
              onClick={() => {
                if (!window.confirm(`Replace the code for table ${entry}? Its printed card stops working at once, so print the new card straight away. Guests already seated keep their bill.`)) return;
                void onAction("tableCodeChange", { table: entry }, `Table ${entry} has a new code. Print its card now.`, `code-${entry}`);
              }}
            >
              Replace code
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
