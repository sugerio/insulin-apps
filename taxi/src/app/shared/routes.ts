import { z } from "zod";
import { PROFILE_PARAM, meSchema, type Permission } from "./access.ts";
import { documentListSchema, readResultSchema } from "./documents.ts";
import { FORM_LANGUAGES } from "./engine/rules.ts";
import { estimateSchema } from "./estimate.ts";
import { decideHintSchema, hintListSchema, hintParamsSchema } from "./hints.ts";
import { confirmSlipsSchema, createSlipSchema, revisionBodySchema, saveAnswersSchema, slipListSchema, updateSlipSchema } from "./returns.ts";
import {
  createPersonSchema,
  idSchema,
  peopleListSchema,
  personSchema,
  savePersonalInfoSchema,
  setYearPeopleSchema,
  startYearSchema,
  taxYearSchema,
  updatePersonSchema,
  yearKeySchema,
  yearListSchema,
} from "./people.ts";
import { createShareSchema, createdShareSchema, profileListSchema, shareListSchema, shareSchema, updateShareSchema } from "./sharing.ts";

// The API's route table: the server mounts these paths, the browser calls them through `apiRequest`, and
// `GET /api/catalog` publishes them for AI agents and API clients (AGENTS.md, "Publish your API"). The platform's tick
// (`POST /api/scheduled`) and `GET /api/health` are not in it.
//
// Every route acts on one tax profile, the caller's own unless `?profile=<id>` names one shared with them, except those
// marked `profile: false`, which are about the caller (`GET /api/profiles`). Those marked `browserOnly` (sharing) are
// for people in the browser only.
//
// A `{year}` in a path is the year's key, `2025-ca` or `2025-us` (each year's `key`), or the bare year, `2025`, while the
// profile has that year for one country only: a profile can hold Canada's and the United States' year of the same
// number, and then a bare year is refused with 409.

export interface Route<
  Params extends z.ZodType | null = z.ZodType | null,
  Body extends z.ZodType | null = z.ZodType | null,
  Response extends z.ZodType | null = z.ZodType | null,
> {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  summary: string;
  /** The permission the caller needs; null for any identified caller. */
  permission: Permission | null;
  params: Params;
  body: Body;
  /** The answer's schema; null for 204 No Content. */
  response: Response;
  /** False for a route about the caller rather than a profile: it takes no `?profile=`. */
  profile?: false;
  /** For people in the browser only: refused to AI agents and API clients, and left out of their catalog. */
  browserOnly?: true;
}

const route = <P extends z.ZodType | null, B extends z.ZodType | null, R extends z.ZodType | null>(spec: Route<P, B, R>) => spec;

const yearParams = z.strictObject({ year: yearKeySchema });
const personParams = z.strictObject({ id: idSchema });
const slipParams = z.strictObject({ year: yearKeySchema, id: idSchema });
const shareParams = z.strictObject({ id: z.uuid() });

/** The query every route that acts on a profile takes, as JSON Schema for the catalog. */
export const PROFILE_QUERY = {
  type: "object",
  properties: {
    [PROFILE_PARAM]: {
      type: "string",
      format: "uuid",
      description: "The profile to act on, one shared with you (GET /api/profiles lists them). Leave it out for your own.",
    },
  },
  additionalProperties: false,
} as const;
const documentParams = z.strictObject({ year: yearKeySchema, id: idSchema });

export const apiCatalogSchema = z.strictObject({
  endpoints: z.array(
    z.strictObject({
      method: z.string(),
      path: z.string(),
      summary: z.string(),
      query: z.record(z.string(), z.unknown()).nullable(),
      body: z.record(z.string(), z.unknown()).nullable(),
      idempotencyKey: z.boolean(),
    }),
  ),
});
export type ApiCatalog = z.infer<typeof apiCatalogSchema>;

export const routes = {
  getMe: route({
    method: "GET",
    path: "/api/me",
    summary: "Who is calling: their role and permissions here.",
    permission: null,
    params: null,
    body: null,
    response: meSchema,
  }),
  getCatalog: route({
    method: "GET",
    path: "/api/catalog",
    summary: "The endpoints the caller may use, with their request bodies as JSON Schema.",
    permission: null,
    params: null,
    body: null,
    response: apiCatalogSchema,
  }),
  listProfiles: route({
    method: "GET",
    path: "/api/profiles",
    summary: "The tax profiles you can open: your own first, then those shared with you, each with your role on it. Pass a profile's id as ?profile= to any other route to act on it.",
    permission: null,
    params: null,
    body: null,
    response: profileListSchema,
    profile: false,
  }),
  listShares: route({
    method: "GET",
    path: "/api/shares",
    summary: "Whose profile this is and who it is shared with, each with their role (Admin, Editor or Viewer).",
    permission: "taxi.view",
    params: null,
    body: null,
    response: shareListSchema,
  }),
  createShare: route({
    method: "POST",
    path: "/api/shares",
    summary:
      "Share the profile with someone by their e-mail address, as Admin (prepares and shares), Editor (prepares) or Viewer (reads). They are told by e-mail and find it under Shared with you once they sign in with that address. Browser only.",
    permission: "taxi.share",
    params: null,
    body: createShareSchema,
    response: createdShareSchema,
    browserOnly: true,
  }),
  updateShare: route({
    method: "PATCH",
    path: "/api/shares/:id",
    summary: "Change the role someone has on the profile. Browser only.",
    permission: "taxi.share",
    params: shareParams,
    body: updateShareSchema,
    response: shareSchema,
    browserOnly: true,
  }),
  removeShare: route({
    method: "DELETE",
    path: "/api/shares/:id",
    summary: "Stop sharing the profile with someone; anyone may remove their own share to leave a profile shared with them. Browser only.",
    permission: "taxi.view",
    params: shareParams,
    body: null,
    response: null,
    browserOnly: true,
  }),
  listYears: route({
    method: "GET",
    path: "/api/years",
    summary: "The people in the profile and its tax years, each with its key (2025-ca, 2025-us), country and progress; a year can be started for each country.",
    permission: "taxi.view",
    params: null,
    body: null,
    response: yearListSchema,
  }),
  startYear: route({
    method: "POST",
    path: "/api/years",
    summary:
      "Start a tax year (only supported years) for a country (country: ca, the default, or us) with the people in it: you, your spouse to prepare both returns together, and the dependants who lived with you. Starting one that exists returns it unchanged. A profile can hold the same year for each country (both countries' returns for one year, such as a U.S. citizen living in Canada); each has its own key, as 2025-ca and 2025-us, which the year paths take.",
    permission: "taxi.prepare",
    params: null,
    body: startYearSchema,
    response: taxYearSchema,
  }),
  getYear: route({
    method: "GET",
    path: "/api/years/:year",
    summary:
      "A tax year, by its key (2025-us; or 2025 when the profile has that year for one country only): its country, who is in it, the marital status, a married couple's US filingStatus (joint or separate), each adult's province (a US year: state) and residency, open issues, and each return with who is on it (members: one adult, or both spouses on a US joint return) and its steps.",
    permission: "taxi.view",
    params: yearParams,
    body: null,
    response: taxYearSchema,
  }),
  getEstimate: route({
    method: "GET",
    path: "/api/years/:year/estimate",
    summary:
      "What the tax engine computes for each return of the year from what is entered so far: the result lines, each one complete, estimated or missing, and the engine input to explain them.",
    permission: "taxi.view",
    params: yearParams,
    body: null,
    response: estimateSchema,
  }),
  listHints: route({
    method: "GET",
    path: "/api/years/:year/hints",
    summary:
      "Checks on each return of the year, like a tax program's check and optimize: savings worked out with and without a change of answers (effect is what the combined refund less balance owing of the year's returns goes up by), and things to know. Each has a state: open, applied (an accepted saving) or dismissed.",
    permission: "taxi.view",
    params: yearParams,
    body: null,
    response: hintListSchema,
  }),
  decideHint: route({
    method: "POST",
    path: "/api/years/:year/hints/:hint",
    summary:
      "Decide on a hint of an adult's return: accept a saving (its answers are saved, and the answers it changed are kept to undo it), dismiss a hint, or undo either. A saving stays applied while every answer it set is unchanged; after that it is offered again only if it still saves something, and undo only removes its decision. Send the revision you read.",
    permission: "taxi.prepare",
    params: hintParamsSchema,
    body: decideHintSchema,
    response: taxYearSchema,
  }),
  setYearPeople: route({
    method: "PUT",
    path: "/api/years/:year/people",
    summary:
      "Change who is in a tax year. Including your spouse prepares both returns together. Someone taken out loses their facts, answers, slips and the files uploaded in their return for the year (a file still holding someone else's slip stays, in the person preparing's return); taking the spouse out of a US joint return makes it married filing separately. Send the revision you read; a stale one is refused with 409.",
    permission: "taxi.prepare",
    params: yearParams,
    body: setYearPeopleSchema,
    response: taxYearSchema,
  }),
  savePersonalInfo: route({
    method: "PUT",
    path: "/api/years/:year/personal-info",
    summary:
      "Save the year's facts: marital status on December 31, a married couple's filingStatus on a US year (joint or separate), and each adult's province and residency (province holds a US year's state). Send the revision you read; a stale one is refused with 409.",
    permission: "taxi.prepare",
    params: yearParams,
    body: savePersonalInfoSchema,
    response: taxYearSchema,
  }),
  listDocuments: route({
    method: "GET",
    path: "/api/years/:year/documents",
    summary: "The files uploaded for the year, newest first, with what reading each one found.",
    permission: "taxi.view",
    params: yearParams,
    body: null,
    response: documentListSchema,
  }),
  uploadDocument: route({
    method: "POST",
    path: "/api/years/:year/documents",
    summary:
      "Upload one file (PDF, PNG or JPEG, up to 10 MiB) for AI to read into slips: send its bytes as the body with its Content-Type, its name in an X-File-Name header (URI-encoded; required, as a file replaces the one of the same name in the return), and the adult whose return it is uploaded in as an X-Person-Id header (the person preparing without it). Slips found are added unconfirmed to the adult whose name is on them. A slip naming someone else in the year, who has no return here (a child), isn't added, but a receipt for them (such as a medical receipt) goes to this adult; a slip whose name matches no one in the year, or several, goes to this adult, marked to check whose it is. A file with the name of one in the same return, changed or not, replaces it and its slips once read into slips (listed in replaced); if it can't be, the earlier one is kept. Otherwise the same file under another name, or the same slips, already in the year are not saved again, even when uploaded at the same time (status duplicate). An upload that fails part-way changes nothing.",
    permission: "taxi.prepare",
    params: yearParams,
    body: null,
    response: readResultSchema,
  }),
  readDocumentAgain: route({
    method: "POST",
    path: "/api/years/:year/documents/:id/read",
    summary:
      "Read a file again that couldn't be read (status failed or not_available), from the bytes already stored. Its slips are added as for an upload; a file whose slips are already in the year is removed (status duplicate).",
    permission: "taxi.prepare",
    params: documentParams,
    body: null,
    response: readResultSchema,
  }),
  deleteDocument: route({
    method: "DELETE",
    path: "/api/years/:year/documents/:id",
    summary:
      "Delete an uploaded file and every slip read from it, confirmed or not, in whichever adult's return it is. Send the revision you read.",
    permission: "taxi.prepare",
    params: documentParams,
    body: revisionBodySchema,
    response: taxYearSchema,
  }),
  saveAnswers: route({
    method: "PUT",
    path: "/api/years/:year/answers",
    summary:
      "Save an adult's answers to the year's questions, or a dependant's in the year to the questions asked about dependants: {question: value}, money as decimal text, yes/no as true/false, null to clear. A date is YYYY-MM-DD, a day of the year's own (400 otherwise). From 2026, where an adult of a US year lived (residence1State to residence3From) is kept only beside their No to livedInStateAllYear: a Yes, or clearing that answer, removes it, and sent without a No it isn't kept. The questions are in GET /api/years/{year}/estimate. A choice the app makes by working the year out each way (on a US return filed separately with both returns here, whether both spouses itemize, or federally, with one of them a head of household living apart, whether that spouse itemizes; on a Minnesota return, the 529 credit or subtraction) can't be answered: 400. Send the revision you read.",
    permission: "taxi.prepare",
    params: yearParams,
    body: saveAnswersSchema,
    response: taxYearSchema,
  }),
  listSlips: route({
    method: "GET",
    path: "/api/years/:year/slips",
    summary:
      "Every slip of the year's adults: type, issuer, boxes as printed, and whether it was confirmed against the paper slip. A slip read by AI lists in unsure the boxes to check against the document: with no amount, a box AI couldn't read; with an amount, one AI wasn't sure of, or whose amount isn't in the text of the digital PDF it was read from.",
    permission: "taxi.view",
    params: yearParams,
    body: null,
    response: slipListSchema,
  }),
  addSlip: route({
    method: "POST",
    path: "/api/years/:year/slips",
    summary:
      "Add a slip for an adult of the year: its type (one of the year's slip types, such as T4 or T5 in Canada, W2 or INT in the US), issuer and boxes as printed; a code box (such as box 7 of a 1099-R) holds one of its codes. It starts unconfirmed. A W-2's box NQ (the part of box 1 that is a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan, not printed on the form) is refused with 400 when it is more than box 1, or missing while box 11 has an amount (0 if none of box 1 is such a pension).",
    permission: "taxi.prepare",
    params: yearParams,
    body: createSlipSchema,
    response: taxYearSchema,
  }),
  updateSlip: route({
    method: "PATCH",
    path: "/api/years/:year/slips/:id",
    summary:
      "Change a slip's issuer or boxes (boxes replaces them all). The slip goes back to unconfirmed. A box AI wasn't sure of is no longer marked once it is in boxes; one AI couldn't read stays marked until it is (0 if it is blank on the slip). With boxes, a W-2's box NQ (the part of box 1 that is a pension or annuity from a nonqualified deferred compensation plan or a nongovernmental 457(b) plan, not printed on the form) is refused with 400 when it is more than box 1, or missing while box 11 has an amount (0 if none of box 1 is such a pension).",
    permission: "taxi.prepare",
    params: slipParams,
    body: updateSlipSchema,
    response: taxYearSchema,
  }),
  removeSlip: route({
    method: "DELETE",
    path: "/api/years/:year/slips/:id",
    summary: "Remove a slip. Send the revision you read.",
    permission: "taxi.prepare",
    params: slipParams,
    body: revisionBodySchema,
    response: taxYearSchema,
  }),
  confirmSlips: route({
    method: "POST",
    path: "/api/years/:year/slips/confirm",
    summary:
      "Confirm the unconfirmed slips of one adult (personId), or of every adult without it: someone checked each one against the paper slip. With slipIds, only those slips (each must be in the year, and the adult's when personId is given; 400 otherwise). Refused with 400, naming each box, while a slip has a box AI couldn't read and no amount: enter it first (0 if it is blank on the slip); and while a W-2 with an amount in box 11 has no box NQ, named at slips.<id>.boxes.NQ.",
    permission: "taxi.prepare",
    params: yearParams,
    body: confirmSlipsSchema,
    response: taxYearSchema,
  }),
  listPeople: route({
    method: "GET",
    path: "/api/people",
    summary: "Everyone in the profile, the same every year.",
    permission: "taxi.view",
    params: null,
    body: null,
    response: peopleListSchema,
  }),
  addPerson: route({
    method: "POST",
    path: "/api/people",
    summary: "Add a person to the profile: you (once), a spouse or common-law partner (once), a child or another dependant.",
    permission: "taxi.prepare",
    params: null,
    body: createPersonSchema,
    response: personSchema,
  }),
  updatePerson: route({
    method: "PATCH",
    path: "/api/people/:id",
    summary: "Change a person's name, relationship or birth date.",
    permission: "taxi.prepare",
    params: personParams,
    body: updatePersonSchema,
    response: personSchema,
  }),
  removePerson: route({
    method: "DELETE",
    path: "/api/people/:id",
    summary: "Remove a person from the profile, with their facts in every tax year. You can't remove yourself.",
    permission: "taxi.prepare",
    params: personParams,
    body: null,
    response: null,
  }),
} as const;

export type Routes = typeof routes;
export type AnyRoute = Routes[keyof Routes];
export const ROUTE_TABLE: readonly AnyRoute[] = Object.values(routes);

/** An endpoint that answers with a file, not JSON: served apart from the route table, and in the catalog with it. */
export interface FileRoute {
  method: "GET";
  path: string;
  summary: string;
  permission: Permission;
  /** Its query parameters, as JSON Schema; null for none. */
  query: Record<string, unknown> | null;
}

export const fileRoutes = {
  documentFile: {
    method: "GET",
    path: "/api/years/:year/documents/:id/file",
    summary: "An uploaded file's bytes as stored: the PDF, PNG or JPEG itself, with its Content-Type, to look at beside the slips read from it.",
    permission: "taxi.view",
    query: PROFILE_QUERY,
  },
  returnForms: {
    method: "GET",
    path: "/api/years/:year/returns/:personId/forms",
    summary:
      "A finished return as a PDF (application/pdf): the CRA's T1 and provincial form with the amounts filled in, then a worksheet. A year prints only on its own year's forms: while some of the forms a return needs aren't out yet for its year, the PDF holds the forms that are out and the worksheet, which names the others first, by agency. For a resident of Quebec, the federal forms are followed by a list of what to write on each line of Revenu Québec's TP-1 and its schedules, to copy by hand onto Revenu Québec's own forms: Taxi fills in none of them, in any year. A US return prints on the IRS's Form 1040 and the schedules and forms it uses (Form 1116 for each category with Canadian tax, Form 2555 when wages are excluded), then for a resident of California FTB's Form 540, for a resident of New York Form IT-201, for a resident of Virginia Form 760, for a resident of New Jersey Form NJ-1040, for a resident of Arizona Form 140, for a resident of Kansas Form K-40, for a resident of Wisconsin Form 1, for a resident of Indiana Form IT-40 (from 2026), for a resident of Iowa Form IA 1040 (from 2026), for a resident of Nebraska Form 1040N (from 2026) and for a resident of Oklahoma Form 511 (from 2026), with their schedules, and for a resident of Minnesota (from 2026) the list of each entry to type into the Minnesota Department of Revenue's own fill-in forms, and for a resident of Connecticut (from 2026) the list of each entry to write by hand on the Connecticut Department of Revenue Services' own forms, drawn on none of them; on a joint return only the person preparing's prints (404 for the spouse). Refused with 400 for another language, with 409 while anything is left before filing (the message says what), and with 503 when canada.ca, irs.gov, ftb.ca.gov, tax.ny.gov, tax.virginia.gov, nj.gov, azdor.gov, ksrevenue.gov, revenue.wi.gov, forms.in.gov, revenue.iowa.gov, revenue.nebraska.gov or oklahoma.gov doesn't answer or its form changed.",
    permission: "taxi.view",
    query: {
      type: "object",
      properties: {
        ...PROFILE_QUERY.properties,
        download: { type: "string", description: "Set (download=1) to get the PDF as an attachment to save; without it, it opens inline." },
        language: { type: "string", enum: [...FORM_LANGUAGES], description: "fr gives the list for Revenu Québec's forms in French, for its French forms; the CRA's forms and the worksheet stay in English. en by default." },
      },
      additionalProperties: false,
    },
  },
} as const satisfies Record<string, FileRoute>;
