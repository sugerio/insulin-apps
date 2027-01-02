# Taxi's tax rules

All of Taxi's tax knowledge is here, as YAML: `rules/<country>/<year>/`, one folder per year (`ca/2025`, `us/2025`).
`npm run rules` checks every folder and writes what the app ships, `node_modules/.taxi-rules/<country>-<year>.json`;
the format of each file is in `src/app/shared/engine/compile.ts`, and `taxi/AGENTS.md` says what to run. The JSON is
build output, outside the files the platform stores and git keeps: `npm run dev`, `typecheck`, `test` and `build` run
`npm run rules` first, so every install writes its own.

## A year's folder

- `year.yaml`: the country, the year, the year it extends (a later year lists only what changes), the result lines a
  return shows with when each shows, the balances (refund and amount owed), the outcome line hints compare, and what
  AI reading is told.
- Any other `.yaml` file holds entries, in any split: `params` (each figure with its official source), `lines`
  (formulas), `questions`, `slips`, `hints`, `forms` (what goes in each row of an official form), `formLayout` (where,
  measured from the form's PDF by `npm run form-layout`; `form-layout.yaml`), `formsToAdd` (with a line's amount,
  `{line.<id>}`, written in), `notes` (what Finish and the worksheet say about filing that names no form, with
  sentences that apply only sometimes, `more`, and a line's amount, `{line.<id>}`, or the due date, `{due}`, written
  in), `formsNotOut` (a form new in the year that Taxi doesn't print yet, by the id it will have in `forms`: its
  `title`, its publisher's `site`, such as `www.irs.gov`, and when it `applies`; Finish and the worksheet name it among
  the forms not out yet, by agency, after the year before's forms the year doesn't list, until a year lists it in
  `forms`), `otherStates` (how each US state treats the wages a resident of
  another earns there: `other-states.yaml`), and `states` (below). A year defines each entry once, wherever it is.
- `states/<code>/`: a US state's own folder (below). Nothing else may be a folder.

**A year's words.** A text a person reads (a label, a line's or a param's source, an `unsupported()` reason, a
question, a hint, a slip type, a filing note, a form to add) is kept by the years that extend its year, so it writes
what moves with the year as the year's: `{year}`, `{nextYear}` and `{lastYear}`; a birth year as `{year-<n>}` ("born in
{year-65} or earlier" is 1960 in 2025 and 1961 in 2026); a figure as the param it is, `{param.<id>}` (its value as the
forms print it: "over ${param.oasRecoveryThreshold}" is "over $95,323" in 2026) and a rate as `{param.<id>%}` ("15%").
The compiler refuses a param that isn't one, or is a table of brackets. A figure no param holds (one worked out from
others) is written out, and a later year that changes it overrides the text without it. `test/engine/inherited-texts.test.ts`
checks that no text a year keeps writes out a figure of a param that changes, or a birth year.

An `unsupported()` reason, what the return says it doesn't work out, can name an amount: `{line.<id>}` is that line's
amount from the side of the line the reason is in, `{spouse.line.<id>}` the spouse's (an excess IRA contribution,
`rules/us/2025/adjustments.yaml`); a line for each dependant names no spouse's line.

## A US state's folder

Each US state Taxi prepares a return for is its own rules area: a state's change touches only its own files, so several
states can be built at once without conflicts. A state's rules for a year go in `rules/us/<year>/states/<code>/`, its
code in lower case (`states/il/`), in any `.yaml` files there:

- its entry under `states`, by its code in capitals (`states.IL`), which only its folder may declare: its `name`
  (`Illinois`); `files`, the line that is 1 when a return has the state's return; its `form` (`Form IL-1040`) and its
  `partYearForm`, the part-year and nonresident form Taxi refuses; its `credit`, the form its return claims the credit
  for tax paid to another state on, which Taxi refuses unless the entry says `credits: wages`: its own lines then work
  out that credit for wages another state taxed (New Jersey's Schedule NJ-COJ, `states/nj/coj.yaml`), and the shared
  refusals leave those wages to them (`state.credits`); the hook another state's credit for tax paid to this one reads,
  `creditTax` and `creditIncome`, named together: the line of the tax that counts (after the state's credits, before
  its payments, reading its refusals: never a refund or a balance) and of the income it is on, lines of its own folder
  (the compiler checks each). A credit reads them with `otherStateTax(code, entry)` and `otherStateIncome(code,
  entry)` on the person's return of that state when Taxi prepares it and doesn't refuse it, and otherwise the entry,
  an answer the credit's form asks, never a 0 assumed; two returns whose credits read each other's tax are refused.
  `creditState` and `creditStates` give the other states a credit is for, and `countFormsWithout` counts the W-2s
  that don't show a state's wages, a W-2 read as two slips once (`rules.ts` FUNCTIONS); its `agency` and `site`,
  who publishes its forms and where, so Finish names its form as not out yet by them until the year's folder has it;
  its hooks, lines of its own that
  the shared machinery reads: `joint`, 1 when its return of a couple is a joint one (without it, as the federal return
  is filed), and `required`, 1 when its filing requirement asks for the return (where it is 0, Finish says so); the
  kinds of its return Taxi prepares, `kinds` (`resident`, `partYear` and `nonresident`: `resident` alone when it names
  none, and the compiler refuses any other kind), which its own build adds to; its
  `result` lines with `resultWhen` (when each
  shows) and its `balance` (`refund` and `owing`), which the summary, Finish and the worksheet show after the federal
  ones, by code; its `outcome` line, its refund less the amount owed, which hints and decisions add on each return that
  shows its balance, as its refund's `resultWhen` says (the compiler refuses a state they would count twice or not at
  all: 2025's `RESULT.net` counts California and New York itself); the `worksheet` lines that sum it up; what Finish
  says of filing its forms (`finish`), and of what Taxi leaves out of its return that can change its amounts
  (`disclosures`, if any: after `finish`, as Virginia's deductions Taxi doesn't claim); what is left to do by hand
  (`toDo`, filing `alone` and `joint`), and what only some returns have left (`notes`: each a `line` and a `text`,
  which the worksheet says after `toDo` on a return where that line is 1, as California's on FTB 3514's Part IX with
  the Foster Youth Tax Credit); and where to mail it (`mail`). While a form of the return isn't out yet, Finish says
  the `disclosures` without `finish`, and the worksheet the `notes` under the return's name (the state's, for its first
  return) without `toDo` or `mail`.
  A state's filing can hold more than one return (`returns`, after its own: New Jersey's NJ-1040NR beside its NJ-1040
  for a part-year resident): each a `name`, which its balance has, and its own `files`, `form`, hooks, `result`,
  `resultWhen`, `balance`, `outcome`, `worksheet`, `finish`, `disclosures`, `toDo`, `notes` and `mail`. Finish,
  the worksheet, the summary, the hints and the PDF list and count each return Taxi prepares, its own state's and
  another's, once; the compiler refuses two returns of one name, or a result line in two (Wren and Yarrow,
  `test/fixtures/state-machinery/`, SUG-12311);
- its params, lines and questions, each figure with its official source;
- its forms, and their layouts: `npm run form-layout -- us/<year> IL1040=<pdf>` writes a state's form's layout in its
  own folder, as `form-layout.yaml`;
- its text in Taxi's Docs, `docs.md` (not YAML, so the compiler leaves it alone): a fragment for each place the in-app
  and public Docs speak of the state, its item in each list of the states, its paragraph or section, and its caution or
  listed-forms sentence. The pages place every state's fragments in order, so adding a state needs no edit of a shared
  page: `npm run docs` rewrites the public pages, which are kept in git for the gateway, and a conflict in one is
  resolved by running it again, once any edit made in the page itself is moved into its template or a state's
  `docs.md`. A later year's folder for the state replaces it with its own `docs.md` (`src/app/shared/docs/state-docs.ts`
  has the format; `taxi/AGENTS.md`, "A state's Docs").

**How a form is written in.** A form's amounts follow its agency's host (`amountStyleOf` in
`src/app/shared/engine/forms.ts`: brackets and commas, or New York's minus sign and no commas) unless its entry in
`forms` says otherwise, as Virginia's, Ohio's and Pennsylvania's forms ask (SUG-10745 §5):

- `sign: minus` or `sign: brackets`, and `separators: false` or `true`: the form's own amount style, over its
  host's (`styleOf`), drawn or listed: Wisconsin's Form 1 and North Carolina's forms, a minus sign and no commas
  (`-3750`, `41250`). A form that sets neither keeps its host's;

- `capitals: true`: every name and word Taxi writes on it in capitals;
- `ticks: oval`: a tick is an oval filled to its box, so every tick box the form fills needs its width and height in
  the layout (`ticks: { single: [page, x, y, width, height] }`);
- `negative: marked`: its amounts are written unsigned, and each line that can be negative names the tick box that
  marks it, `negative: { fill: <box> }` (a LOSS box or oval, filled) or `negative: { minus: <box> }` (Ohio's sign box,
  a "-" written in it), or on a listed form only, `negative: { cross: <box> }` (an X in it: Massachusetts's "IF A LOSS,
  MARK AN X IN BOX", which Taxi doesn't draw yet). A negative amount on a line with none refuses printing (409), so a
  loss is never written as a gain. Such a form sets no `sign`;
- an amount whose place is a comb of the layout, `combs: { "1": [page, x, y, cell, cells] }`, is written one digit
  per cell, right-aligned to its last cell, with no comma, on a form in whole dollars that writes its amounts
  unsigned; an amount with more digits than cells, or with cents, refuses printing;
- a personal fact never longer than a number of characters (`FACT_LENGTHS` in `src/app/shared/engine/rules.ts`:
  `lastNameLetters` and `spouseLastNameLetters`, the first four letters of a last name in capitals, which Virginia's
  Form 760 asks for beside each Social Security number) is written one character per cell of a comb from its first
  cell; the compiler refuses it in a comb with fewer cells, and any other text in a comb that has a number of cells;
- an amount whose place is a row of cells measured one by one (SUG-10763's NJ-1), `digitCells: { "15": [page, y,
  [dollar cells' centres], [the two cents cells' centres]] }`, is written one digit per cell, the dollars right-aligned
  to the last dollar cell and the cents in the cents cells, with nothing the form prints (no comma, no point), on a
  form that writes its amounts unsigned (`negative: marked`, with no box on a line where it can't take a negative,
  as New Jersey's "Do not report a loss on Form NJ-1040"). A zero the form asks for (`zero: true`) is "0" in the last
  dollar cell and "00" in the cents. Without cents cells, the form is in whole dollars and an amount with cents refuses
  printing, as with a comb; so does an amount with more digits of dollars than cells;
- `printPages` (SUG-10763's AZ-2): the pages of the form's PDF it never prints, `never: [7]`, and those it prints only
  when completed, `ifCompleted: [[3, 4], 5, 6]`, in groups that print together (Arizona's Form 140: "page 3 and 4 (if
  completed)" and "pages 5 and/or 6 (if completed)"). A page is completed when Taxi places anything on it, a zero the
  form asks for included; the layout's page numbers stay the PDF's, and the pages print in its order. The compiler
  refuses a page the PDF doesn't have or named twice, anything placed on a page never printed, and a form left with no
  page that always prints. Wisconsin's Form 1 sets none: "Be sure to file all five pages of Form 1".

Every return's PDF asks to be printed at actual size, whatever its forms (SUG-10763's G-1): its viewer preference
`PrintScaling` is `None`, as Minnesota requires and North Carolina and Wisconsin ask.

Where `npm run form-layout` places a form by its fill-in fields (`scripts/form-irs.ts`), it reads what the entry needs
from them: each tick box's size, each comb its label numbers as that line's amount comb, with its cells, and each row
of one-character boxes the form prints a decimal point between, two boxes before its end, as the amount of the line
whose number is printed just left of it (`digitRows`: by the boxes' places and the form's printed text, never their
names, which on the NJ-1040 don't say their line). A row with no such point (a social security number, a name, a code,
a date) is left alone, and one whose line number isn't printed beside it is read when `IRS_PLACES` names its first box
with `digits: true`. A text box not set to the right is a row too when `IRS_PLACES` names it with `amount: true` (Form
760's exemptions in dollars). Virginia's forms (tax.virginia.gov) are read by their tooltips, as California's are, and
`vaLineOf` finds the line a tooltip starts with ("1. Federal Adjusted Gross Income" is line 1). A form with a French
version, or copied by hand (Revenu Québec's), has none of these settings. The Connecticut Department of Revenue
Services' forms (portal.ct.gov) have no fill-in fields and no cents lines: each line is placed by its printed number and
the ".00" after it, and each box by its label (`measureCtForm`, `CT_PLACES`), only to order the list, as they are never
drawn on.

**The forms Taxi lists.** Taxi never draws on the forms of the agencies in `LISTED_AGENCIES`
(`src/app/shared/engine/rules.ts`): Revenu Québec's, and until each answers, the North Carolina, Massachusetts,
Minnesota and Kentucky Departments of Revenue's, the Vermont Department of Taxes's, the West Virginia Tax Division's,
the Rhode Island Division of Taxation's, the Utah State Tax Commission's and the Connecticut Department of Revenue
Services' (Chengjun Yuan's decision of 2026-12-26 on SUG-10770). For each of their forms the return needs, the PDF
lists what goes where (`src/app/shared/engine/by-hand.ts`),
for the person to copy by hand onto Revenu Québec's form, to type into the state agency's own fill-in form, or to write
by hand on the form of a state agency whose forms have no fill-in fields (`entry: "hand"`: West Virginia's, and
Connecticut's, printed). A US agency's forms are those of its state's folder (`states/nc/`) on its site (`ncdor.gov`):
the compiler refuses one of them without `byHand`, a form of that
folder on another site, and `byHand` on any other form (a `www.mass.gov` form outside `states/ma/` too); a form not
out yet has no layout and isn't checked. `byHand` gives the words the list needs: `boxes`, what each box named in words
asks for (a field's, or the box a loss is marked in); `columns`, each column's heading; in English and in French
(`{ en, fr }`) on a form with a French version, a text on another; and on a listed US form, typed in or written by hand,
`notes`, what its list says of it besides (North Carolina's: leave out page 1). A listed US form may have the settings above (`sign`,
`separators`, `capitals`, `ticks: oval`, `negative: marked` with `fill`, `minus` or `cross`, `wholeDollars`
and a field's `zero`), and its list writes each entry as they say; it is never printed, so it has no `printPages`.

From 2026, a state's return shares the machinery of `rules/us/2026/state-returns.yaml`: the state tax withheld on the
person's own forms for the state of the return (`ST.ownWithheld`, `ST.ownWages`: `sumWhere` takes `state.code` as a
code), and the refusals every state's return makes, which its own scope line adds (`line.ST.scope`, as California's
Form 540 adds `CALSCOPE.return`): a part-year resident or nonresident, asked as `livedInStateAllYear`; wages or state
tax withheld for another state, or for none named; and spouses filing jointly who lived in two states.

**Each state's own instance of the shared lines** (SUG-12310). A shared line (`ST.*`) is worked out for the return of
the state whose line reads it: a line of `states/nj/` that reads `line.ST.ownWithheld` (or, on a joint return,
`spouse.line.ST.ownWithheld`) gets New Jersey's, and `state.code` (`NJ`) and `state.kind`, the person's kind of return
there that Taxi prepares (`resident`, `partYear`, `nonresident`, or `none`), are New Jersey's in it. So one evaluation
works out a person's resident return and a nonresident one side by side, each from its own state's boxes 16 and 17,
and Explain and the worksheet name each instance by its state (`Zephyr: State income tax withheld…`; in code,
`evaluation.line("p1", "ST.ownWithheld@NJ")`). The compiler marks the lines of a state's folder that read them
(`Line.state`), and refuses a shared line (`ST.*`) in a state's folder and `state.*` anywhere but a state's lines and
forms to add and the shared lines; a form to add of a state's folder that reads them is that state's too
(`FormToAdd.state`), its words' amounts included, but for the `applies` of one for each dependant, worked out from the
dependant's side; read anywhere else (a form, the year's forms to add, a hint), a shared line is for the person's
state on December 31, as is a state's line worked out for someone who files no return of that state (Pennsylvania's
tax forgiveness reads a spouse's PA-40 lines), so while every state prepares a resident's return alone each person
reads their own state's, as before. A person's kinds of return come from today's facts (`Evaluation.stateReturns`): a
resident's in the state they lived in on December 31 (`person.province`); a nonresident's in a state whose wages a W-2
reports to it (box 15, box 16, through `ST.ownWages`) when `other-states.yaml` says it taxes them (`wages: taxed`) and
no `reciprocity` entry of its leaves them to the person's own state, and when its entry's `kinds` has `nonresident`;
but for someone who lived in that state for part of the year, or whose spouse in the same state on December 31 did on a
joint return, when its `kinds` has no `partYear` (they were its resident for a time: Finish names its part-year resident
return, where a W-2 shows it).
Otherwise the kind is `none`: that state's return stays refused on the home state's return, and Finish names it as
before. A nonresident's return refuses spouses in two states and a mover in words of its own, and leaves the rest of
its sourcing to its state's build (`test/engine/state-machinery.test.ts`, with Yarrow, a test state that prepares one,
beside Zephyr). A state whose wages come from box 16 of the Forms W-2 alone adds a Canadian employer's wages entered
under Income from Canada (`line.US.ownCanadianWages`) to them, as Massachusetts, New Jersey and Pennsylvania do, or
refuses them with `line.ST.scopeCanadianWages`. An `unsupported()` reason there names the state of its return from its entry: `{state}`,
`{stateForm}`, `{partYearForm}`, `{stateCredit}` and `{stateAgreements}` (rules.ts STATE_WORDS). A full-year resident's
income from Canada reaches every state's return, through federal AGI or those wages: a state that credits income tax
paid to Canada or a Canadian province refuses it with a line of its own, `<ST>SCOPE.canadaTax` (Massachusetts's, North
Carolina's, New York's, Arizona's and South Carolina's), as its `Figures:` task decides.

**Where each adult lived in the year** (SUG-12314). Someone who answers No to `livedInStateAllYear` is asked where they
lived: `residence1State` (the state on January 1), `residence2State` and `residence2From`, and, when that isn't the
December 31 state, `residence3State` and `residence3From`: a choice of state and a `date` answer (`YYYY-MM-DD`, a day
of the rule set's year, kept as written and read in a formula as its day of the year, January 1 being 1; only an adult's,
on Personal info). `ST.residence` checks them (a move on January 1, a state twice in a row, moves out of order, and more
than three states are refused by name) and gives the number of periods. A state's own lines read what follows from them
for the state of their return: `state.days`, the days the person lived there in the year, and `stateMonths(n)`, the
months in which they lived there `n` days or more (all of a shorter month counts), so each state counts months by its
own rule (`stateMonths(1)` any day, `stateMonths(15)` 15 days or more, `stateMonths(31)` whole months); `stateMonthsAway(n)`
counts the months with `n` days or more not lived there by the same rule (New Jersey's NJ-1040NR prorates by the months
of nonresidence), so a month can count on both sides of a move or on neither. `state.from` and `state.to` are the first
and last day of the person's period there, as days of the year (1 and 365 for all of it; 0 when they didn't live there, or
lived there for two periods, which one date can't say): a form prints them with a `date` field, `{ date: <formula>,
format: MM/DD/YY }`, a day of the year written in the form's format (`MM`, `DD`, `YY` and `YYYY`, with `/`, `-`, `.`, a
space or nothing between them) in a box or a comb, and nothing for 0, as New Jersey's NJ-1040 and NJ-1040NR print a part-year
resident's residency dates (through its lines `NJ.residentFrom` and `NJ.residentTo`: a form reads no state fact itself;
SUG-14471). A state whose
`kinds` has `partYear` gets a part-year resident's return of a person who lived there for part of the year
(`state.kind` `partYear`, December 31's state too), and `ST.scopeResidency` doesn't refuse it; a state without one keeps
the refusal, which names the state lived in on January 1 once it is given (a reason names a choice's answer in its
option's words as `{answer.<id>}`, once `given(answer.<id>)` says it is answered). The engine reads the questions by
their names in `RESIDENCE` (rules.ts), through `ST.residence`, which reads no kind of return. Finish and the worksheet
name each state of the history before the December 31 one whose return Taxi doesn't prepare for that person (no `files`
line of the state's is 1), with the days they lived there, and on a joint return the spouse's (print.ts
`livedInUnprepared`, SUG-14473): a mover out of New Jersey with no New Jersey W-2 may have to file its part-year
resident return. Only a history a return asks, and that holds, and never a state without an income tax on wages
(`other-states.yaml`) or one a W-2 of theirs names, whose part-year resident return `otherStateWages` names instead.

`npm run rules` compiles each state's folder to a file of its own, `node_modules/.taxi-rules/us-<year>-<code>.json`,
beside the year's, and the app finds every such file by its name: no list in the code changes with a state. Personal
info's state picker (the states whose entry prepares a resident's return), the balances, and the notes on Finish and the
worksheet come from the year's `states`; a state without an entry keeps the "federal return only" note, but for someone
Taxi prepares another state's return for (a nonresident's), who is told instead that Taxi doesn't prepare their own
state's; a state with no income tax return keeps its "no state income tax" words.

**Adding a state:** create `rules/us/<year>/states/<code>/` with the state's entry and its rules, from its `Figures:`
task; `npm run rules`; its `docs.md`, copied from the nearest state's (Virginia's for a return printed on the state's
forms, North Carolina's for one Taxi lists), with each fragment that applies, at least one of them a `canada…` fragment
saying what the return does with a resident's income from Canada and whether it refuses a credit for Canada's tax (the
slots `usTaxBasics.tsx` lists), then `npm run docs`; `npm run form-layout`
for its forms once they are out; golden cases in `test/golden/us-<year>/` (loose files, which `npm run golden` packs
into the state's pack); and its test fixture, `test/support/states/<code>.ts`, copied from the nearest state's (South Carolina's, or North Carolina's for one Taxi
lists) and written by hand, never from the rules or the Docs it checks: its name, its task, its years, the caution on its
return or its listed agency, its item in each list of the states the Docs give that the shared tests check, and its
lines no golden case makes non-zero (`test/support/state-fixtures.ts` says what each is for). The shared tests build
their lists of the states from the fixtures (SUG-11885), so a state's build edits no shared file: it adds its folder,
its fixture, its golden cases and its own tests (`test/engine/<state>.test.ts`, `test/server/<state>.test.ts`, and
`test/web/<state>.test.tsx` for its Docs, as South Carolina's), and changes only the three public pages `npm run docs`
writes; but a state printed on its own forms is also named, with its agency and its forms' site, in `publisherOf`
(`src/app/server/lib/forms.ts`), the forms route's summary (`src/app/shared/routes.ts`), `docs/public/api.md` and
their test in `test/web/docs.test.tsx`. `test/engine/state-fixtures.test.ts` fails on a state without a fixture, and on
a fixture without a state. What a state is the first to need (a new place in the Docs' templates, an agency added to
`LISTED_AGENCIES`, a form's fields placed in `scripts/form-layout.ts`) is a change of the shared code like any other.
The compiler refuses an entry two folders define, a state's folder that declares another state (or none), a result line
two states claim and two states with one name. `test/fixtures/state-files/` is a worked example: two fictional states.

**2025:** California and New York are in `rules/us/2025/california.yaml` and `new-york.yaml`, declared in
`rules/us/2025/states.yaml`; `year.yaml` lists their result lines and balances too, and must say the same (the compiler
checks it). A later year's folder for one of them (`rules/us/2026/states/ca/`) replaces its 2025 entry, its result lines
and its balance included: 2026 inherits year.yaml's federal lines only. Its rules extend 2025's like any entry (the same
id replaces, `null` removes), and its forms are its own, as forms don't extend. Given an `outcome` line of its own, the
year's outcome line (`RESULT.net`) must stop counting it, which the compiler checks.
