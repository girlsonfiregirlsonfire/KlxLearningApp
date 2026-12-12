# KLX Learning Hub — Presentation speech

About 11 minutes for 15 slides. Speak slowly, look at the jury, and let each slide's animation finish before you point at it.

How the animations work: each slide fades in, then its blocks appear one after the other by themselves (no clicks needed). Press the space bar or the arrow key only to go to the next slide.

## Slide 1 · Cover (0:30)

*On screen: The four roles appear around the hub by themselves.*

Good morning everyone. We are the team behind KLX Learning Hub. In one sentence: we built one place where employees, managers, the Training team and Finance can follow training, see who is late, and get the IFCAM file ready automatically. And there is an AI assistant that answers questions safely. Let me show you how.

## Slide 2 · Agenda (0:20)

*On screen: The seven steps appear from left to right.*

Here is our path today, in seven steps. The problem, our goals and KPIs, the solution, how we worked, the architecture and tools, the data and the AI, and finally the results.

## Slide 3 · The problem (0:50)

*On screen: The four problems appear one by one, then the big number 24.*

Today, training data lives in at least four places: IFCAM, LinkedIn Learning, Pluralsight and the HR file. Each one has its own format. Every time someone joins, leaves or changes team, the IFCAM directory must be rebuilt by hand. Nobody can see quickly who is late on mandatory training. And paid training requests have no clear approval trail. The cost is real: 24 working days every year, just to update the IFCAM directory by hand.

## Slide 4 · Our goals (0:45)

*On screen: Goals on the left, then the six result tiles one by one.*

So we set six goals: one view of all training, an IFCAM directory built automatically, clear compliance, controlled approvals, a safe AI assistant, and rules that the Training team can change without code. On the right are our targets and what we reached. All 17 official tests pass. With today's multilingual prompt, the AI is correct in 98.7 percent of cases, it never invented a number, it blocked every attack, and it answers in about one second. And the manual IFCAM work drops to zero.

## Slide 5 · Our solution (1:00)

*On screen: The nine features appear one by one; the three new ones have a blue frame.*

Our solution is KLX Learning Hub, a web application. It reads the 20 data files, calculates everything once, and shows each person only what they may see. It brings all learning together. It creates the IFCAM file in one click. It shows compliance live: on time, at risk or late. It handles approvals, the course catalogue and certificates. It also prepares the company for real life: an audit simulator that draws a sample, checks the evidence and gives a grade from A to D; a mobility path that lists the trainings needed after a move and sends the arrival kit in one click; and a compliance weather that forecasts the next weeks. It includes a safe AI assistant, by text or by voice. And it keeps a history of every action. The key idea: everyone sees the same numbers, because there is only one calculation.

## Slide 6 · Beyond the basics (0:50)

*On screen: The voice card first, then the six new pages one by one.*

We then went beyond the basics. First, you can talk to the assistant: by text or by voice, in Tunisian Derja, Arabic, French, English or Portuguese. The app finds the language by itself, reads the answer aloud, and the audio never leaves our server. On the right, six new tools. The compliance weather forecasts the compliance rate week by week. Mobility paths show which trainings a person needs after a move, and send the arrival kit in one click. The audit simulator draws a sample, checks the evidence and gives a grade from A to D. The org chart shows each team. New HR and training files are imported every week, checked and compared before use. And every table has Excel-style filters.

## Slide 7 · How we worked (0:40)

*On screen: The seven steps appear from left to right, then our rules.*

We worked in seven steps. We started by reading the rules and the 17 official tests. Then we cleaned the data, turned the business rules into calculations, built a secure server, and built one screen per role. We tested four AI options and kept the best one. Finally, we run all 17 tests automatically. Our principle: every requirement has an automatic test, and we choose with numbers, not opinions.

## Slide 8 · Architecture (0:50)

*On screen: Screens, then engine, then AI, then files, then the arrows.*

Now the how. Think of the application as three parts. On the left, the screens: what users see and click. In the middle, the engine: it checks who you are, reads the data, calculates compliance, runs approvals, builds the IFCAM file and remembers every change. On the right, the AI assistant, with Whisper for voice, which only receives the data the user is allowed to see, and the data files, with new versions every week. The most important point is at the bottom: one single calculation feeds the screens, the files and the AI, so the numbers always match.

## Slide 9 · Our tools (0:40)

*On screen: The first row of tools, then the second row.*

Here are the tools we used, in simple words. FastAPI runs the server. pandas reads and cleans Excel and CSV files. React and TypeScript build the screens, and Vite starts the app in seconds. Whisper turns voice messages into text, on our own server. Tailwind holds the KLx colors and style. Claude Haiku is the brain of the AI assistant. pytest runs the 17 official tests and 88 automatic checks. And a simple JSON file is the memory of the app.

## Slide 10 · Our choices (0:45)

*On screen: The three choices appear one by one, then our rule.*

Why these tools and not others? We chose FastAPI rather than Java, because our data work is already in Python: one language, one team, and a new feature takes only a few lines. We chose React rather than Angular, because it is lighter, quicker to learn and has many ready-made parts. And we chose a simple file rather than a database, so the jury has nothing to install. Our rule was simple: the simplest tool that gives a correct, tested prototype in 24 hours, and that can grow later.

## Slide 11 · Data (ETL) (0:50)

*On screen: Collect, clean, use, check: one by one, then the result.*

Data is the foundation, so we treat it in four steps. One: collect the 20 files, and remember where each line came from. New versions arrive every week, by upload or in an inbox folder. Two: clean and match. We find the same person across files by email or ID, never by name only. We put hours in the same unit and dates in the same format. Three: use. We get 1,246 active employees, 4,730 learning activities, and a new IFCAM directory of 1,258 people with 2,160 changes listed. Four: check. Every new file is checked, and every change is shown before import. We never guess sensitive values like hours or identities.

## Slide 12 · Saved files (0:40)

*On screen: The app's memory first, then the three output files.*

What does the app remember? On the left is its memory, a file called app_state.json. Every update is saved there: rules, assignments, approvals, certificates, alerts and the history of who did what. It is saved after each change and reloaded at restart, so nothing is lost. On the right are the files the app produces: the new IFCAM directory, ready to import; the change report, with the old and the new value for each change; and a short summary of the starting point.

## Slide 13 · The AI assistant (0:50)

*On screen: The six steps of an answer, then the six details.*

How does the AI assistant give safe answers? Every question goes through six steps. First, we check who is asking, and refuse if the person is not allowed. Second, we remove tricks hidden in the text. Third, we give the AI only the data this person may see. Fourth, Claude Haiku writes a short answer, in the language of the question. Fifth, we double-check that every number really exists in the data. And sixth, the user gets the answer, with the same numbers as the dashboard. If anything looks wrong, we show the standard calculated answer instead. So privacy never depends on the AI itself. And the assistant speaks your language: Derja, Arabic, French, English or Portuguese, also by voice.

## Slide 14 · Choosing the AI (0:50)

*On screen: The chart, then our choice, then the reasons.*

How did we choose the AI? We did not guess. We tested four options on 64 questions taken from our own data, including attack attempts. Claude Haiku gave the most correct answers, 96.9 percent, and resisted attacks best, 90.9 percent. It is also the fastest AI, about half a second, and around 20 times cheaper than the bigger Sonnet model. The free local model was not safe enough. So Haiku was the clear choice. We re-tested it with today's multilingual prompt on 75 questions: 98.7 percent correct.

## Slide 15 · Results (0:40)

*On screen: The four results, then next steps, then thank you.*

To conclude: we have a working hub, and it is proven by tests. All 17 official tests pass, with 88 automatic checks. The AI is correct 98.7 percent of the time and never invented a number. Next steps would be a company database and single sign-on, a live link to LinkedIn and Pluralsight, email and Teams alerts, and direct upload to IFCAM. Thank you for your attention. We are happy to answer your questions.

---

Total speaking time: about 11 min 0 s.

## Tips for questions

- **"Is the AI safe?"** Privacy is applied before the AI is called. The AI only receives the data the person may see, and every number it writes is checked.
- **"Why not Java?"** Our data work is in Python, so one language for everything was faster and simpler for a 24-hour prototype.
- **"What happens if the AI is down?"** The app shows the standard calculated answer. Nothing breaks.
- **"Does my voice go to an outside service?"** No. Whisper runs on our own server; the audio never leaves it. Only the written question goes to the AI, like a typed one.
- **"How does the compliance weather work?"** Each unfinished training due in a week counts as missed with the group's observed late rate. Sunny means 90% or more, then cloudy, rainy and stormy.
- **"What if a weekly file is wrong?"** It is checked first. A file that loses more than 20% of its rows, or is older than the one in use, is rejected, and every change is shown before import.
- **"Is it ready for production?"** It is a working prototype. The next steps are a company database, single sign-on and live links to the learning platforms.
