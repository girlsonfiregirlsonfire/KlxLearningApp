# KLX Learning Hub — Pitch and demo script

**Goal (jury): sell the product.** Show what the app does for people and how far it can go. No technical words in the talk: the technical details are in the appendix (slides 11–18), for the walkthrough.

**Timing: about 9 min 20 s in total** — 5 min 20 s of talk and 4 min of live demo.

Each slide fades in, then its blocks appear by themselves. Press the space bar or the arrow key only to go to the next slide.

## The talk

### Slide 1 · Cover (0:20)

*On screen: The four roles appear around the hub.*

Good morning. We are Mouna and Amina, and this is KLX Learning Hub: the one place where every employee, every manager, the Training team and Finance follow training together. Let us show you why you will want it.

### Slide 2 · Agenda (0:15)

*On screen: The seven steps appear from left to right.*

In ten minutes: the problem, our promise, the product, how we worked, a live demo, its potential, and why it matters.

### Slide 3 · The problem (0:45)

*On screen: The four problems appear one by one, then the big number 24.*

Today, training data is spread across four tools, each with its own format. Every arrival, departure or move means rebuilding the IFCAM list by hand. Managers cannot see quickly who is late on a mandatory training. And paid training requests have no clear trail. That costs 24 working days a year just for IFCAM, and a real risk at every audit.

### Slide 4 · Our promise (0:40)

*On screen: Goals on the left, then the six result tiles one by one.*

So we made a promise, and we kept it. The IFCAM work drops from 24 days to zero. All 17 official tests pass. The assistant gives the right answer 98.7 percent of the time, never invents a number, blocks every attempt to see data it should not, and speaks five languages, by text or by voice.

### Slide 5 · The product (0:50)

*On screen: The nine features appear one by one; the three new ones have a blue frame.*

KLX Learning Hub is one web app for four roles, and everyone sees the same numbers. All learning in one place. The IFCAM file in one click. Compliance live: on time, at risk or late. Approvals and the catalogue. And three things that go further: an audit simulator to rehearse before the real audit, a mobility path that prepares the trainings of someone who changes job, and a compliance weather that shows today what next month will look like.

### Slide 6 · What each person gets (0:50)

*On screen: The four roles appear one by one.*

What does each person get, from day one? The employee knows what to do and by when, and can simply ask the assistant, even by voice, in Derja. The manager sees the whole team at a glance, and the risks ahead. The Training team stops the manual work: the IFCAM file is one click, and new HR files are checked every week. And Finance keeps the budget under control, with a clear approval trail.

### Slide 7 · How we worked (0:30)

*On screen: The seven steps appear from left to right, then our rules.*

How did we build it fast and reliably? Seven steps, from the official rules to the proof. Our rule: every requirement has an automatic test, and we decide with numbers, not opinions.

### Slide 8 · Live demo (4:00)

*On screen: The four demo steps appear one by one. Then switch to the app.*

"Enough slides: let's see it live. Four roles, one app, four minutes."

Follow the demo script below, then come back to slide 9.

### Slide 9 · Potential (0:40)

*On screen: Today, next, tomorrow, then the banner.*

And this is only the start. Today it is ready for about 1,250 employees. Next: single sign-on, alerts in Teams, a live link to the learning platforms and a direct upload to IFCAM. Tomorrow: the other entities of the group, skills and career paths, and personal recommendations. The base is built: every new need is just a new screen on the same engine.

### Slide 10 · Why KLX Learning Hub (0:30)

*On screen: The four results, then our message, then thank you.*

To sum up: less manual work, no missed training, and calm audits. Ready to use today, ready to grow tomorrow. Thank you. We are happy to answer your questions.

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

### Slide 11 · Appendix: technical walkthrough

For the technical walkthrough, here is how it works under the hood.

### Slide 12 · Architecture

Now the how. Think of the application as three parts. On the left, the screens: what users see and click. In the middle, the engine: it checks who you are, reads the data, calculates compliance, runs approvals, builds the IFCAM file and remembers every change. On the right, the AI assistant, with Whisper for voice, which only receives the data the user is allowed to see, and the data files, with new versions every week. The most important point is at the bottom: one single calculation feeds the screens, the files and the AI, so the numbers always match.

### Slide 13 · Our tools

Here are the tools we used, in simple words. FastAPI runs the server. pandas reads and cleans Excel and CSV files. React and TypeScript build the screens, and Vite starts the app in seconds. Whisper turns voice messages into text, on our own server. Tailwind holds the KLx colors and style. Claude Haiku is the brain of the AI assistant. pytest runs the 17 official tests and 88 automatic checks. And a simple JSON file is the memory of the app.

### Slide 14 · Our choices

Why these tools and not others? We chose FastAPI rather than Java, because our data work is already in Python: one language, one team, and a new feature takes only a few lines. We chose React rather than Angular, because it is lighter, quicker to learn and has many ready-made parts. And we chose a simple file rather than a database, so the jury has nothing to install. Our rule was simple: the simplest tool that gives a correct, tested prototype in 24 hours, and that can grow later.

### Slide 15 · Data (ETL)

Data is the foundation, so we treat it in four steps. One: collect the 20 files, and remember where each line came from. New versions arrive every week, by upload or in an inbox folder. Two: clean and match. We find the same person across files by email or ID, never by name only. We put hours in the same unit and dates in the same format. Three: use. We get 1,246 active employees, 4,730 learning activities, and a new IFCAM directory of 1,258 people with 2,160 changes listed. Four: check. Every new file is checked, and every change is shown before import. We never guess sensitive values like hours or identities.

### Slide 16 · Saved files

What does the app remember? On the left is its memory, a file called app_state.json. Every update is saved there: rules, assignments, approvals, certificates, alerts and the history of who did what. It is saved after each change and reloaded at restart, so nothing is lost. On the right are the files the app produces: the new IFCAM directory, ready to import; the change report, with the old and the new value for each change; and a short summary of the starting point.

### Slide 17 · The AI assistant

How does the AI assistant give safe answers? Every question goes through six steps. First, we check who is asking, and refuse if the person is not allowed. Second, we remove tricks hidden in the text. Third, we give the AI only the data this person may see. Fourth, Claude Haiku writes a short answer, in the language of the question. Fifth, we double-check that every number really exists in the data. And sixth, the user gets the answer, with the same numbers as the dashboard. If anything looks wrong, we show the standard calculated answer instead. So privacy never depends on the AI itself. And the assistant speaks your language: Derja, Arabic, French, English or Portuguese, also by voice.

### Slide 18 · Choosing the AI

How did we choose the AI? We did not guess. We tested four options on 64 questions taken from our own data, including attack attempts. Claude Haiku gave the most correct answers, 96.9 percent, and resisted attacks best, 90.9 percent. It is also the fastest AI, about half a second, and around 20 times cheaper than the bigger Sonnet model. The free local model was not safe enough. So Haiku was the clear choice. We re-tested it with today's multilingual prompt on 75 questions: 98.7 percent correct.

## Tips for questions

- **"Is it safe?"** Each person only sees what they are allowed to see. The assistant only receives that data, and every number it writes is checked.
- **"Does my voice go to an outside service?"** No. The voice is turned into text on our own server; the audio never leaves it.
- **"What if the assistant is down?"** The app shows the standard calculated answer. Nothing breaks.
- **"How does the compliance weather work?"** It looks at how often each team finishes on time, and applies that to the trainings due in the coming weeks.
- **"What if a weekly HR file is wrong?"** It is checked first, and every change is shown before it is used. A broken or older file is refused.
- **"Is it ready for production?"** It works today, with all 17 official tests passed. The next steps are single sign-on, a company database and live links to the learning platforms.
