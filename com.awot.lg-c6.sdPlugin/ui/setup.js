// Shared by the settings panels: shows the part of the panel that belongs to the action it was
// opened for, and runs the TV section (the status line and the Pair button).
//
//   <div data-for="input" hidden>   shown in the Input key's panel only
//
// The status line is the plugin's: it sends { event: "status", tone, text } when the panel
// opens and whenever the connection changes. "Test sound switching" asks the plugin to run the
// sound test; its answer, { event: "soundTest", state, verdict, lines }, is shown under the button.

(() => {
  const render = (status) => {
    const box = document.getElementById("status");
    if (!box || !status) return;
    box.textContent = status.text ?? "";
    box.dataset.tone = status.tone ?? "info";
  };

  const MARKS = { true: "✓", false: "✗", null: "–" };

  /** The sound test's answer: "running", an error, or the verdict and a line per way tried. */
  const renderSound = (answer) => {
    const box = document.getElementById("soundResult");
    const button = document.getElementById("soundTest");
    if (!box) return;
    const line = (text, className) => {
      const el = document.createElement("div");
      el.textContent = text;
      if (className) el.className = className;
      box.append(el);
    };
    box.hidden = false;
    box.replaceChildren();
    if (button) button.disabled = answer.state === "running";
    if (answer.state === "running") return line("Testing… this can take up to a minute.", "busy");
    if (answer.state === "error") return line(answer.message ?? "The test could not run.", "fail");
    line(answer.verdict ?? "", answer.works ? "ok" : "fail");
    for (const l of answer.lines ?? []) line(`${MARKS[String(l.ok)] ?? "–"} ${l.route}: ${l.text}`, "route");
  };

  document.addEventListener("DOMContentLoaded", async () => {
    const client = window.SDPIComponents?.streamDeckClient;
    if (!client) return;
    client.sendToPropertyInspector.subscribe((message) => {
      const payload = message?.payload ?? message;
      if (payload?.event === "status") render(payload);
      if (payload?.event === "soundTest") renderSound(payload);
    });
    const { actionInfo } = await client.getConnectionInfo();
    const kind = String(actionInfo?.action ?? "").split(".").pop();
    for (const el of document.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== kind;
    document.getElementById("pair")?.addEventListener("click", () => client.send("sendToPlugin", { event: "pair" }));
    document.getElementById("soundTest")?.addEventListener("click", () => client.send("sendToPlugin", { event: "soundTest" }));
    client.send("sendToPlugin", { event: "status" });
  });
})();
