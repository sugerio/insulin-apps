// T-CFG-1: one table of `insulin.agentAccess` cases, run through each validator of the manifest (readAgentAccess in
// list-apps.mjs, check-insulin-app.mjs), which must agree: absent or false is off, true is on for a personal app, and
// anything else is refused, so the field never means two things.
export const NOT_BOOLEAN = 'insulin.agentAccess must be true or false'
export const NOT_PERSONAL = "agentAccess is for a personal app; an organization's app always has AI agents"

export const AGENT_ACCESS_CASES = [
  { case: 'absent, on a personal app', insulin: { personal: true }, agentAccess: false },
  { case: 'absent, on an organization app', insulin: {}, agentAccess: false },
  { case: 'false, on a personal app', insulin: { personal: true, agentAccess: false }, agentAccess: false },
  { case: 'false, on an organization app', insulin: { agentAccess: false }, agentAccess: false },
  { case: 'true, on a personal app', insulin: { personal: true, agentAccess: true }, agentAccess: true },
  { case: '"yes"', insulin: { personal: true, agentAccess: 'yes' }, refused: NOT_BOOLEAN },
  { case: '1', insulin: { personal: true, agentAccess: 1 }, refused: NOT_BOOLEAN },
  { case: 'null', insulin: { personal: true, agentAccess: null }, refused: NOT_BOOLEAN },
  { case: 'true, on an organization app', insulin: { agentAccess: true }, refused: NOT_PERSONAL },
  { case: 'true, on an app with personal false', insulin: { personal: false, agentAccess: true }, refused: NOT_PERSONAL },
]

/** The refusal as each validator words it: the app's name first, as its neighbours' are. */
export const refusal = (app, message) => new RegExp(`App ${JSON.stringify(app)}: ${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
