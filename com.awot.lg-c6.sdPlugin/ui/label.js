// Shared by the key settings panels: under the Label field, how the label will show on the key
// when it won't fit whole ("On the key: PlayStatio…"). The plugin measures it with the same code
// that draws the key, so the panel asks, with its current choices, whenever one changes; the
// Label field counts as changed at every keystroke.
//
//   → { event: "labelPreview", settings: { label, input, app, customApp } }
//   ← { event: "labelPreview", shown, cut }
//
//   <div data-label-preview hidden></div>   in the section with the Label field

(() => {
  document.addEventListener("DOMContentLoaded", async () => {
    const client = window.SDPIComponents?.streamDeckClient;
    if (!client) return;
    const { actionInfo } = await client.getConnectionInfo();
    const kind = String(actionInfo?.action ?? "").split(".").pop();
    const section = document.querySelector(`[data-for="${kind}"]`);
    const box = section?.querySelector("[data-label-preview]");
    if (!box) return; // a key without a Label field

    client.sendToPropertyInspector.subscribe((message) => {
      const answer = message?.payload ?? message;
      if (answer?.event !== "labelPreview") return;
      box.hidden = !answer.cut;
      box.textContent = answer.cut ? `On the key: “${answer.shown}”. A shorter label shows whole.` : "";
    });

    let timer = null;
    const ask = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const settings = {};
        for (const name of ["label", "input", "app", "customApp"]) {
          const value = section.querySelector(`[setting="${name}"]`)?.value;
          if (typeof value === "string") settings[name] = value;
        }
        client.send("sendToPlugin", { event: "labelPreview", settings });
      }, 80);
    };
    // Fired by every control, also when the stored settings arrive; it does not bubble, hence "capture".
    document.addEventListener("valuechange", ask, true);
    ask();
  });
})();
