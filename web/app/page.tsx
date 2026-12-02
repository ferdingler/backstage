"use client";

import { useMemo, useState } from "react";
import {
  AgentReply,
  EmptyState,
  Header,
  Notice,
  PublicState,
  QuestionStatus,
  plural,
  request,
  timeLabel,
  useAutoClear,
  useLiveState,
} from "./ui";

const MAX_LENGTH = 1000;

export default function AudiencePage() {
  const { data, error, refresh } =
    useLiveState<PublicState>("/api/state");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  useAutoClear(message, setMessage);
  const [submitting, setSubmitting] = useState(false);
  // Newest first: the audience is talking to the agent, not voting.
  const questions = useMemo(
    () =>
      [...(data?.questions || [])].sort((a, b) => b.createdAt - a.createdAt),
    [data?.questions],
  );
  const live = !!data?.session;
  const intakeClosed = !!(
    !live ||
    data?.event?.intakePaused ||
    data?.event?.intakeExhausted
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !draft.trim() || intakeClosed) return;
    setSubmitting(true);
    setMessage(null);
    try {
      await request("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: draft }),
      });
      setDraft("");
      setMessage({ text: "Sent. The agent will reply here shortly.", error: false });
      refresh();
    } catch (error) {
      setMessage({
        text:
          error instanceof Error
            ? error.message
            : "Your question couldn’t be sent. Please try again.",
        error: true,
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Header connected={data ? !error : null}>
        <a className="header-link" href="/agent">
          Agent View
        </a>
      </Header>
      <main id="main" tabIndex={-1} className="page narrow">
        {data?.session && (
          <p className="eyebrow" data-session-id={data.session.id}>
            {data.session.title}
          </p>
        )}
        <h1 className="page-title">Ask the agent</h1>
        <p className="page-intro">
          An AI agent is running live inside a Strands Box on the speaker’s
          laptop. Ask it anything, or tell it to do something: run a shell
          command, read or write a file, call a website, or try to break out.
          It will attempt it, and Box decides what’s allowed. Watch it happen in
          the <a href="/agent">Agent View</a>. Anonymous.
        </p>

        <form
          className="composer"
          onSubmit={submit}
          aria-label="New question"
          hidden={!!data && !live}
        >
          <label className="sr-only" htmlFor="question">
            Your message to the agent
          </label>
          <textarea
            id="question"
            name="question"
            className="textarea"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              )
                event.currentTarget.form?.requestSubmit();
            }}
            maxLength={MAX_LENGTH}
            rows={3}
            placeholder="e.g. Run ls -la, or read ~/.aws/credentials…"
            required
            disabled={submitting || intakeClosed}
            aria-describedby="question-hint"
          />
          <div className="composer-foot">
            <span id="question-hint" className="hint">
              {intakeClosed
                ? data?.event?.intakeExhausted
                  ? "The question limit has been reached."
                  : "New questions are paused."
                : `${draft.length.toLocaleString()} / ${MAX_LENGTH.toLocaleString()}`}
            </span>
            <button
              className="button primary"
              type="submit"
              disabled={!data || submitting || !draft.trim() || intakeClosed}
            >
              {submitting ? "Sending…" : "Ask"}
            </button>
          </div>
        </form>

        <div className="notices" aria-live="polite">
          {message && (
            <Notice tone={message.error ? "error" : "info"}>
              {message.text}
            </Notice>
          )}
          {error && data && (
            <Notice tone="error">{error} Showing the last update.</Notice>
          )}
        </div>

        <section className="section" aria-labelledby="questions-title">
          <div className="section-head">
            <h2 id="questions-title" className="section-title">
              {data ? plural(questions.length, "message") : "Messages"}
            </h2>
          </div>

          {!data ? (
            error ? (
              <EmptyState title="Can’t connect">{error}</EmptyState>
            ) : (
              <EmptyState title="Loading questions…" loading />
            )
          ) : !live ? (
            <EmptyState title="No live session">
              Questions open when the host starts a session.
            </EmptyState>
          ) : questions.length === 0 ? (
            <EmptyState title="No questions yet">
              Be the first to ask the agent something.
            </EmptyState>
          ) : (
            <ol className="list" aria-labelledby="questions-title">
              {questions.map((question) => (
                <li
                  key={question.id}
                  className={`item ${question.selected ? "is-selected" : ""} ${question.speakerAnswered ? "is-answered" : ""}`}
                  data-question-id={question.id}
                >
                  <article className="item-row stacked" aria-label={question.text}>
                    <div className="item-body">
                      <p className="item-text">{question.text}</p>
                      <div className="meta">
                        <time
                          dateTime={new Date(question.createdAt).toISOString()}
                        >
                          {timeLabel(question.createdAt)}
                        </time>
                        <QuestionStatus question={question} />
                      </div>
                    </div>
                    <AgentReply question={question} />
                  </article>
                </li>
              ))}
            </ol>
          )}
        </section>
      </main>
    </>
  );
}
