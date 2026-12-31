# Test states on the 2026 US rules

Test fixtures for test/engine/state-machinery.test.ts, not tax rules: Zephyr (`ZZ`), Yarrow (`YY`) and Wren (`WW`),
fictional states whose folders the test copies into a scratch copy of `rules/us/2026/states/zz/`, `yy/` and `ww/`, as a
real state's rules go (taxi/AGENTS.md; test/support/state-machinery.ts), with their codes added to the state codes of the slips' state boxes, `ZZ` to Wisconsin's reciprocity
agreements there, and each to `other-states.yaml` as a state that taxes a nonresident's wages, Yarrow with an agreement
that leaves an Illinois resident's wages to Illinois. Their returns read the shared state machinery
(`rules/us/2026/state-returns.yaml`): its withholding, and the refusals each adds to its tax. Zephyr prepares a
resident's return only, as every real state does today; Yarrow a nonresident's too (`kinds`), Form YY-40NR, a return of
its own in its entry (`returns`), so one person's two state returns are worked out side by side, each from its own
state's boxes; and Wren (`WW`), whose resident return takes another state's wages without refusing them, so its
resident's Yarrow return prints beside it, each listed with its own balance and mailing (SUG-12311). With
`zephyrRules("ZZ", { partYear: true })`, Yarrow prepares a part-year resident's return as well (SUG-12314), and its lines
that count the days and months someone lived there serve the tests of where each adult lived in the year. Every figure,
form, agency and address here is
invented, and their forms aren't out, so Finish names each by its agency.
