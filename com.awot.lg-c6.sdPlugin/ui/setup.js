// Shared by the settings panels: shows the part of the panel that belongs to the action it was
// opened for, and runs the TV section (the status line and the Pair button).
//
//   <div data-for="input" hidden>   shown in the Input key's panel only
//
// The status line is the plugin's: it sends { event: "status", tone, text } when the panel
// opens and whenever the connection changes.

(() => {
  const render = (status) => {
    const box = document.getElementById("status");
    if (!box || !status) return;
    box.textContent = status.text ?? "";
    box.dataset.tone = status.tone ?? "info";
  };

  document.addEventListener("DOMContentLoaded", async () => {
    const client = window.SDPIComponents?.streamDeckClient;
    if (!client) return;
    client.sendToPropertyInspector.subscribe((message) => {
      const payload = message?.payload ?? message;
      if (payload?.event === "status") render(payload);
    });
    const { actionInfo } = await client.getConnectionInfo();
    const kind = String(actionInfo?.action ?? "").split(".").pop();
    for (const el of document.querySelectorAll("[data-for]")) el.hidden = el.dataset.for !== kind;
    document.getElementById("pair")?.addEventListener("click", () => client.send("sendToPlugin", { event: "pair" }));
    client.send("sendToPlugin", { event: "status" });
  });
})();
