"use client";

import { useEffect, useState } from "react";
import {
  EmptyState,
  Header,
  HostState,
  Icon,
  Notice,
  TALKING_POINTS_MAX,
  TITLE_MAX,
  request,
  useLiveState,
  useModal,
} from "../ui";

function sessionUrl(id: string) {
  return `/host/session?id=${encodeURIComponent(id)}`;
}

function NewSessionDialog({
  open,
  busy,
  close,
  create,
}: {
  open: boolean;
  busy: boolean;
  close: () => void;
  create: (title: string, talkingPoints: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [points, setPoints] = useState("");
  const ref = useModal(open, () => {
    setTitle("");
    setPoints("");
  });
  return (
    <dialog
      ref={ref}
      className="dialog wide"
      aria-labelledby="new-session-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      onClose={() => open && close()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (title.trim()) create(title.trim(), points);
        }}
      >
        <h2 id="new-session-title" className="dialog-title">
          New session
        </h2>
        <p className="dialog-text">
          Starts paused. Go live when you are ready for questions.
        </p>
        <label className="label" htmlFor="new-session-name">
          Title
        </label>
        <input
          id="new-session-name"
          className="input text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={TITLE_MAX}
          autoComplete="off"
          autoFocus
          required
          disabled={busy}
        />
        <label className="label spaced" htmlFor="new-session-points">
          Talking points <span className="optional">(optional)</span>
        </label>
        <textarea
          id="new-session-points"
          className="input notes"
          rows={8}
          value={points}
          onChange={(event) => setPoints(event.target.value)}
          maxLength={TALKING_POINTS_MAX}
          disabled={busy}
        />
        <div className="dialog-actions">
          <button
            className="button"
            type="button"
            onClick={close}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            className="button primary"
            type="submit"
            disabled={!title.trim() || busy}
          >
            {busy ? "Creating…" : "Create session"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export default function HostHome() {
  const { data, error } = useLiveState<HostState>("/api/host/state");
  const [newOpen, setNewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    // Old links used /host?session=ID for the session screen.
    const old = new URLSearchParams(location.search).get("session");
    if (old) location.replace(sessionUrl(old));
  }, []);

  async function create(title: string, talkingPoints: string) {
    setBusy(true);
    setMessage("");
    try {
      const result = await request<{ sessionId: string }>("/api/host/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create-session", title, talkingPoints }),
      });
      location.assign(sessionUrl(result.sessionId));
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The session couldn’t be created. Please try again.",
      );
      setBusy(false);
    }
  }

  const sessions = [...(data?.sessions || [])].sort(
    (a, b) => Number(b.live) - Number(a.live) || b.createdAt - a.createdAt,
  );

  return (
    <>
      <Header label="Host" connected={data ? !error : null}>
        <a className="header-link" href="/agent" target="_blank" rel="noreferrer">
          Agent view
        </a>
      </Header>
      <main id="main" tabIndex={-1} className="page wide">
        <section className="session-bar" aria-label="Sessions">
          <h1 className="session-title">Sessions</h1>
          <button
            type="button"
            className="button primary"
            onClick={() => setNewOpen(true)}
          >
            <Icon name="plus" size={18} />
            New session
          </button>
        </section>
        <div className="notices" aria-live="polite">
          {message && <Notice tone="error">{message}</Notice>}
          {error && data && (
            <Notice tone="error">{error} Showing the last update.</Notice>
          )}
        </div>
        {!data ? (
          error ? (
            <EmptyState title="Can’t load sessions">{error}</EmptyState>
          ) : (
            <EmptyState title="Loading sessions…" loading />
          )
        ) : sessions.length === 0 ? (
          <EmptyState title="No sessions yet">
            Create one to start collecting questions.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="sessions-table">
              <thead>
                <tr>
                  <th scope="col">Session</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="number">Questions</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} data-session-id={s.id}>
                    <th scope="row">
                      <a href={sessionUrl(s.id)}>{s.title}</a>
                    </th>
                    <td>
                      <span className={`tag ${s.live ? "good" : ""}`}>
                        <span
                          className={`status-dot ${s.live ? "good" : ""}`}
                          aria-hidden="true"
                        />
                        {s.live ? "Live" : "Paused"}
                      </span>
                    </td>
                    <td className="number">{s.questionCount}</td>
                    <td>
                      {new Date(s.createdAt).toLocaleString([], {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      <NewSessionDialog
        open={newOpen}
        busy={busy}
        close={() => setNewOpen(false)}
        create={create}
      />
    </>
  );
}
