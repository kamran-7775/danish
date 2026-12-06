import { listAllComments } from "@/lib/db";
import { deleteCommentAction } from "../../actions";
import { ConfirmForm } from "@/components/admin/Buttons";
import Flash, { type Search } from "@/components/admin/Flash";

/** Visitor comments from the project pop-ups. They appear on the site straight away; delete any you don't want. */
export default async function CommentsPage({ searchParams }: { searchParams: Search }) {
  const { msg, error } = await searchParams;
  const comments = await listAllComments();

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-kicker">Audience</p>
          <h1 className="page-title">Comments</h1>
        </div>
      </header>
      <Flash msg={msg} error={error} />

      <section className="card">
        {comments.length === 0 ? (
          <p className="adm-hint">No comments yet. Visitors can comment in any project&apos;s video pop-up on the site.</p>
        ) : (
          <ul className="rows">
            {comments.map((c) => (
              <li key={c.id} className="row">
                <div className="row__main">
                  <p className="row__title">
                    {c.name} <span className="row__meta">on {c.target === "site" ? "Website" : c.projectTitle || "deleted project"}</span>
                  </p>
                  <p className="comment-body">{c.body}</p>
                  <p className="row__meta">{new Date(c.createdAt.replace(" ", "T") + "Z").toLocaleString()}</p>
                </div>
                <div className="row__actions">
                  <ConfirmForm action={deleteCommentAction} id={c.id} message="Delete this comment?">
                    Delete
                  </ConfirmForm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
