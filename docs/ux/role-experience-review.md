# How each role experiences AiTask

Reviewed December 2026, on branch `feat/role-experience-review`.

## How this was checked

- The local demo only, with made-up companies, people and tasks. Nothing here comes from real clients or staff.
- Two sizes: phone (390 x 844) and laptop (1280 x 800).
- Three states: busy (about 130 tasks, long names, late work), the normal demo, and empty.
- Every main page was opened for every role, in both sizes and both languages.
- The jobs below were clicked through on a phone and a laptop, mostly in English. One or two main jobs per role were then clicked through again in Chinese at both sizes. The remaining jobs were checked in Chinese by reading the pages, not by finishing the job.
- Dark mode was checked on eight main phone screens. Keyboard use was checked on three laptop screens.
- Not checked: the link that lets a client sign in (the local demo does not show it), real email, and a real phone.

"Steps" counts taps, not typing. Findings are ranked in each section, the slowest or most harmful first.

## Problems that touched several roles

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Full task window, phone | The window was taller than the screen and could not scroll. The title, Close, Edit, Delete and the comment box could not be reached. | Everything can be reached by scrolling. | Fixed |
| 2 | Full task window | One tap on "Cancelled" ended the task with no question. | Ask first. | Fixed |
| 3 | Task review | One tap on "Request revision" sent work back with no reason, so Staff had to ask what was wrong. | Open the note first, then "Send back". The note is still optional. | Fixed. See decision 1 |
| 4 | Task panel | A PM or HOD saw a big red "Start work" on other people's tasks. | The main button is the viewer's own next step. | Fixed |
| 5 | Dialogs, laptop | The success message covered the dialog's main button. | Show it above the buttons. | Fixed |
| 6 | Full task window | The "Saved" message appeared off screen. | Keep it in view. | Fixed |
| 7 | Tab rows, phone | The selected tab could be cut off at the edge. | Scroll the selected tab into view. | Fixed |
| 8 | Task panel | A reviewer could ask themself for a review update. | Hide that button for the reviewer. | Fixed |
| 9 | Full task window | An internal task number was shown above the title. | Show only names people know. | Fixed |
| 10 | Any page, phone | The success message covers the page title for about 4.5 seconds. | Leave the title readable. | Not fixed |
| 11 | First visit, phone | The welcome box covers about 40% of the screen. | A smaller first message. | Not fixed |
| 12 | New company form | Save is below the bottom of the screen on a phone and a laptop. | Keep Save in view. | Not fixed |

What already works well: text people typed is protected if they leave, no page scrolls sideways, no page crashed, dark mode is readable, and the keyboard shows where you are and Escape closes a panel.

## Boss (and Super Admin)

The two roles have the same screens and the same choices, so this section covers both.

| Job | Steps | Result |
|---|---|---|
| See what needs a decision | 0, it is at the top of Home | Good |
| Review waiting work | 1 to reach the list, 2 to decide | Was slow, fixed |
| Give a project a PM | 2 | Good |
| Approve a new person | 3 | Good |
| Mark finished work as delivered | 1 to reach the list, 1 each | Was slow, fixed |
| See who is overloaded | 1 | Hard to read on a laptop, fixed |
| Check company health | 1 | Long on a phone |
| Read the month report | 2 | Good |

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Home to Manage work | "Tasks for you to review" landed about two screens above the list it named. "Ready to deliver" jumped only the first time. | Land on the named list, every time. | Fixed |
| 2 | All tasks, laptop | The status and action columns were cut off. | They fit at 1280. | Fixed |
| 3 | Team workload, laptop | The column that says who is overloaded was cut off. | It fits at 1280. | Fixed |
| 4 | Home, Portfolio, phone | About 13 screens long. Many company rows are all zeros and one sentence repeats 14 times. | Companies with a problem first, the rest folded. | Fixed. About 5 screens with 18 companies |
| 5 | Home, Agency pulse, phone | Key table columns are hidden, some chart labels are missing, and the "Pending" colour is nearly invisible. | Readable without turning the phone. | Not fixed |
| 6 | Team workload | "Available" was shown beside people with 5 or 6 late tasks. | The three with the most late work keep "Attention". Everyone else with late work shows the number, for example "2 overdue". | Fixed (decision 2) |
| 7 | All tasks | The first tasks shown are not the most urgent. | Late and urgent first. | Not fixed |
| 8 | Projects without a PM | An empty bar was shown, and "1 open tasks". | No empty bar. "1 open task". | Fixed |

## Project Manager

| Job | Steps | Result |
|---|---|---|
| See what is late or waiting today | 0 | Good |
| Review work and approve it | 2, then 1 to confirm completion | Works, two separate steps |
| Create a task | 1 plus a form with 7 fields | The rest is in a closed section |
| Plan next month for a company | 3 plus the form | Good |
| Mark work as delivered | 1 | Good |
| Add a company | 1 plus the form | Good, it then offers the next step |
| Print or save a month report | 2 | Button was squashed on a phone, fixed |
| Check the calendar | 1 | Crowded on a phone |

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Company page | "Changes saved" and errors showed only at the top of a page about 5 screens long, so saving seemed to do nothing. | Keep the message in view. | Fixed |
| 2 | Company page | The tab bar floated too low and covered the next month's heading and buttons. | It sits at the top. | Fixed |
| 3 | Manage work | The "Today" buttons seemed to do nothing. | They move to the list they name. | Fixed |
| 4 | Month report | The report said 7 delivered but the list below could say nothing was delivered. | List every item that is counted. | Fixed |
| 5 | Month report, phone | The print button was squashed. | A full button. | Fixed |
| 6 | Manage work, phone | The review list starts about two screens down. | Review comes sooner. | Fixed. The two lists above it are closed rows |
| 7 | New task | 9 fields are shown at once, and the task is visible to the client by default. | Ask for the few needed fields first. | Fixed. 7 fields; the closed section says what it will save. The default is unchanged |
| 8 | Company page | "Delete next month's plan" is always a large red button. | Place it somewhere quieter. | Not fixed |
| 9 | Calendar, phone | Task names under the chosen day were too thin to tap easily. | A full height tap area. | Fixed |
| 10 | Calendar, phone | Busy days are hard to read and "+24 more" overlaps. | One clear count per day. | Not fixed |
| 11 | Reports | "100% on time" could sit beside a number of late tasks. | The label now says "Finished work on time". The figure is the same. | Fixed (decision 4) |
| 12 | Team members | Role badges appear twice. | Once. | Not fixed |

## HOD

| Job | Steps | Result |
|---|---|---|
| See the next thing to do | 0 | Was wrong, fixed |
| Review department work | 1 to open, 1 to approve | Was hidden, fixed |
| Send work back | 2 plus a note | Fixed |
| Hand a task to a person | 1 | Was 4 or more, fixed |
| Answer a request for help | 2 | Good |
| See who is busy | 0, scroll down | Good |
| Check department results | 1 | Good |

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Home | "Do this next" showed a staff member's low priority task while 7 reviews were waiting. | Reviews, tasks to hand out and help requests come first. | Fixed |
| 2 | Tasks waiting for a person | The only button was "Start work". Choosing a person was hidden inside "Edit task". | Choose the person right there. | Fixed |
| 3 | Home, phone | A long task name pushed the button off the screen. | Shorten the name, keep the button. | Fixed |
| 4 | Company link | If an HOD opens a company page by link, it says the work is "no longer available", which is not true. | Say this page is not for their role. | Not fixed. No page links there today |
| 5 | Tasks | The top says 17 late, the filter below says 3, because it counts only the open tab. | Say what each number counts. | Not fixed |

## Staff (Designer, Operation, Account)

| Job | Steps | Result |
|---|---|---|
| See what to do next | 0 | Good |
| Start a task | 1 | Good |
| Add a file or link and send for review | 4 to 6 | The button was hard to find, fixed |
| Fix work that was sent back | 2 | The reason was missing, fixed |
| Ask for help | 3 | Good |
| Ask for a later date | 3 | Good |
| Check own schedule | 1 | Good |

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Sent back task | The reviewer's reason was buried in the comments. | "What to fix" is at the top and on Home. | Fixed |
| 2 | Home | Labels such as "Production context", "Linked outputs" and "Clear blocker" needed explaining. | Plain words, for example "At a glance" and "Mark as solved". | Fixed |
| 3 | Task panel | Adding a file took guessing. | A button named "Add a file or link". | Fixed |
| 4 | Home | The next task is shown again as the first row of the list. | Show it once. | Not fixed |
| 5 | Task panel | "Accept assignment" and "Start work" are both offered, with no word on how they relate. | Starting also accepts, and the panel says so. The history shows both in one line. | Fixed (decision 5) |
| 6 | Inbox | A "sent back" notice does not include the reason. | Show the reason. | Fixed |

**Operation:** "Nothing can start yet" is clear when a task waits for an earlier step.

**Account:** sees no companies at all in the demo, so the delivery tracker is empty. It used to say "clear filters", and the projects page told them to create a company, which they cannot do. The wording is fixed. The owner decided to keep it this way (decision 3).

## Client

| Job | Steps | Result |
|---|---|---|
| See what needs an answer | 0, top of Home | Good |
| Approve a delivery | 2 | Good |
| Ask for a change | 2 plus a reason | The wrong button stood out, fixed |
| Send a message | 2 | Good |
| See what is coming | 1 | Good |
| See what the plan includes | 2 | Had internal wording, fixed |
| Read or print the month report | 2 | Fixed |

| # | Page | What happened | What should happen | Status |
|---|---|---|---|---|
| 1 | Services page | "What needs attention" could show ordinary work while a delivery waiting for approval was not mentioned. | Work waiting for the client is always first. Otherwise the card says "Next delivery". | Fixed |
| 2 | Delivery panel | While writing a change, "Approve delivery" was still the big red button. | "Request changes" becomes the main button. | Fixed |
| 3 | Delivery panel | After a change request it showed a warning, "Revision request submitted", and "Running late". | "Your changes were sent to the team." and "The team is working on your changes." | Fixed |
| 4 | Services page | Text about how "scope and prices are saved with this record", and "Billing period". | Plain "Month", and no storage notes. | Fixed |
| 5 | Home, phone | A long delivery name ran off the right edge. | It wraps. | Fixed |
| 6 | Delivery panel | Progress was shown twice. The Chinese Close button broke into two lines. | Shown once. One line. | Fixed |
| 7 | Menu | On one of the two addresses of the Deliveries page, no menu item was marked as current. | The menu always shows where you are. | Fixed |
| 8 | Deliveries | Internal step names such as "Client approval" and "Posting" appear as deliveries. | Show the delivery, not the step. | Fixed (decision 6) |
| 9 | Delivery panel | There are two text boxes, one for the decision and one for messages. | One clear place to write. | Not fixed |

## Decisions by the owner (24 December 2026)

1. **Sending work back takes two taps, and the reason is optional.** Yes, keep it. No change.
2. **"Available" beside people with late work.** No. Anyone with late work now shows how much is late. One rule in `src/lib/taskReporting.ts` serves people and departments. The lists for choosing an assignee already showed late work.
3. **Account staff see more companies.** No. Permissions stay as they are.
4. **"100% on time" says it counts only finished work.** Yes. The label changed wherever the team sees it. The figure did not change, and clients still do not see it.
5. **"Start work" also accepts the task.** Yes, when the person starting is the assignee. The app and the database already saved both together; the screen now says so. Someone else starting the work does not accept it for the assignee. "Accept assignment" stays for people who want to accept first.
6. **Clients see internal steps as separate deliveries.** No. Each deliverable is one row with its own name.

### How decision 6 works

- One rule, `src/lib/clientDeliveries.ts`, builds the list. Home, Deliveries, the services page, the calendar, search, the inbox and the monthly report all use it.
- When a step needs the client's answer, the deliverable moves to the top and opens on that request.
- The date is the date of the last shared step. The deliverable is finished when the team marks it Ready or Delivered, not when one step is done.
- A link to any step, also an old one, opens the deliverable.
- Files, comments and answers from every shared step are together in one panel.
- Client work outside a deliverable is still its own row.
- An approval request says what to check through the brief and files of that step. If the brief is empty, the client only sees the files.
- A step without a deliverable the client can see is still shown under its own name, so nothing disappears.

## Suggested next

The four items listed here (Portfolio length, task form, review list, reason in the notice) are done.

Linux reference pictures for the Staff home and task panel were retaken for this change.
