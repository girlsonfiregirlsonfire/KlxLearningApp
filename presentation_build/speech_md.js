// Writes KLX_Learning_Hub_Speech.md from speech.js. Usage: node speech_md.js ../KLX_Learning_Hub_Speech.md
const fs = require("fs");
const SPEECH = require("./speech.js");
const sec = (t) => { const [m, x] = t.split(":").map(Number); return m * 60 + x; };
const fmt = (n) => `${Math.floor(n / 60)} min ${String(n % 60).padStart(2, "0")} s`;
const numbered = SPEECH.map((s, i) => ({ ...s, n: i + 1 }));
const talk = numbered.filter((s) => s.part !== "appendix");
const appendix = numbered.filter((s) => s.part === "appendix");
const total = talk.reduce((t, s) => t + sec(s.time), 0);

let md = `# KLX Learning Hub — Pitch and demo script

**Goal (jury): sell the product.** Show what the app does for people and how far it can go. No technical words in the talk: the technical details are in the appendix (slides ${appendix[0].n}–${appendix[appendix.length - 1].n}), for the walkthrough.

**Timing: about ${fmt(total)} in total** — ${fmt(total - sec(talk.find((s) => s.part === "demo").time))} of talk and 4 min of live demo.

Each slide fades in, then its blocks appear by themselves. Press the space bar or the arrow key only to go to the next slide.

## The talk
`;
for (const s of talk) {
  md += `\n### Slide ${s.n} · ${s.title} (${s.time})\n\n*On screen: ${s.click}*\n\n`;
  md += s.part === "demo" ? `"Enough slides: let's see it live. Four roles, one app, four minutes."\n\nFollow the demo script below, then come back to slide ${s.n + 1}.\n` : `${s.notes}\n`;
}

md += `
## Live demo script (4 min)

Before you start: the app is open on the dashboard, the microphone is allowed in the browser, and the sound is on.
To change role, use the role selector at the top of the app.

| Time | Role | What you do | What you say |
|---|---|---|---|
| 0:00–0:50 | **Employee** | Open **My learning**: show the deadlines and the statuses. Open the assistant, press the microphone and ask, in Derja or French: *"Which mandatory trainings do I still have to finish?"* | "Everything I must do, and by when. And I can simply ask, in my own language. The answer is read aloud." |
| 0:50–2:00 | **Manager** | Open the **Team dashboard**: on time, at risk, late. Open **Compliance weather**. Open **Audit simulator**, run a draw and show the A–D grade. | "My whole team at a glance. The weather tells me what next month will look like. And I can rehearse the audit before the auditors come." |
| 2:00–3:20 | **Training** | Open **Mobility paths**, pick a person who changes job, show the new trainings, click **Send arrival kit**. Open **Rules, IFCAM & audit** and download the IFCAM file. | "Someone changes job: their new trainings are ready before day one. And the IFCAM file, 24 days of work a year, is now one click." |
| 3:20–4:00 | **Finance** | Open **Paid approvals** and approve a request. | "Every paid training is approved step by step, with a full trail. Back to the slides." |

If something goes wrong in the demo, say "This is exactly what the next slide shows" and move on.

## Technical walkthrough (appendix)

Use these slides only when the jury asks how it works.
`;
for (const s of appendix) md += `\n### Slide ${s.n} · ${s.title}\n\n${s.notes}\n`;

md += `
## Tips for questions

- **"Is it safe?"** Each person only sees what they are allowed to see. The assistant only receives that data, and every number it writes is checked.
- **"Does my voice go to an outside service?"** No. The voice is turned into text on our own server; the audio never leaves it.
- **"What if the assistant is down?"** The app shows the standard calculated answer. Nothing breaks.
- **"How does the compliance weather work?"** It looks at how often each team finishes on time, and applies that to the trainings due in the coming weeks.
- **"What if a weekly HR file is wrong?"** It is checked first, and every change is shown before it is used. A broken or older file is refused.
- **"Is it ready for production?"** It works today, with all 17 official tests passed. The next steps are single sign-on, a company database and live links to the learning platforms.
`;
fs.writeFileSync(process.argv[2] || "speech.md", md);
console.log("wrote", process.argv[2], "talk+demo", fmt(total), "slides", SPEECH.length);
