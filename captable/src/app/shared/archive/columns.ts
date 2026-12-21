// Each archived table's columns and their types (t text, i integer, r real), as src/app/db/schema.ts declares them: a
// test checks this list against it. An import writes these columns and no others.

const COLUMNS: Readonly<Record<string, string>> = {
  orgs: "id:t org_key:t slug:t status:t legal_name:t display_name:t entity_type:t jurisdiction:t incorporation_date:t timezone:t currency:t fiscal_year_end:t ein:t address:t share_unit:t settings:t version:i created_at:i updated_at:i pulley_id:t console_organization_id:t",
  ledger_heads: "org_id:t seq:i genesis_hash:t head_hash:t updated_at:i",
  users: "id:t email:t display_name:t version:i created_at:i updated_at:i imported_at:i",
  idempotency_keys: "id:t scope:t actor:t route:t idem_key:t request_sha256:t response_status:i response_body:t created_at:i console_organization_id:t",
  stock_classes: "id:t org_id:t name:t class_type:t default_id_prefix:t par_value:t original_issue_price:t currency:t is_certificated:i board_approval_date:t stockholder_approval_date:t archived_at:i version:i created_at:i updated_at:i pulley_id:t",
  stock_plans: "id:t org_id:t name:t stock_class_id:t board_approval_date:t stockholder_approval_date:t effective_date:t expiration_date:t archived_at:i version:i created_at:i updated_at:i pulley_id:t",
  vesting_terms: "id:t org_id:t name:t description:t is_template:i template_id:t definition:t definition_sha256:t algorithm_version:i confirmed_by:t confirmed_at:i archived_at:i created_by:t created_at:i pulley_id:t",
  legends: "id:t org_id:t kind:t name:t text:t archived_at:i version:i created_at:i updated_at:i pulley_id:t",
  org_signatories: "id:t org_id:t name:t title:t capabilities:t active:i version:i created_at:i updated_at:i pulley_id:t email:t",
  document_collections: "id:t org_id:t kind:t name:t parent_id:t source:t archived_at:i version:i created_at:i updated_at:i pulley_id:t import_batch_id:t restricted_to_admins:i",
  documents: "id:t org_id:t filename:t content_type:t byte_size:i sha256:t kind:t source:t holder_visible:i holder_published_at:i holder_published_by:t collection_id:t version_label:t supersedes_document_id:t description:t source_created_at:i uploaded_by:t created_at:i updated_at:i archived_at:i version:i pulley_id:t frozen_at:i frozen_manifest_sha256:t import_batch_id:t",
  stakeholders: "id:t org_id:t kind:t display_name:t legal_name:t relationship:t issuer_assigned_id:t address:t phone:t country_of_residence:t tax_status:t hire_date:t comments:t portal_access:t outside_counsel:i archived_at:i version:i created_at:i updated_at:i pulley_id:t pulley_stakeholder_id:t merged_into_id:t merged_at:i merged_by_command_id:t",
  stakeholder_emails: "id:t org_id:t stakeholder_id:t email:t kind:t contact_name:t contact_role:t authorizing_document_id:t added_by:t created_at:i removed_at:i removed_by:t pulley_id:t purpose:t verified_at:i verified_via:t added_reason:t usable_from:i invited_at:i",
  admin_stakeholder_links: "id:t org_id:t email:t stakeholder_id:t source:t created_by:t created_at:i removed_at:i removed_by:t",
  valuations: "id:t org_id:t valuation_type:t name:t provider:t effective_date:t expiration_date:t board_approval_date:t report_version:t method_notes:t report_document_id:t created_by:t created_at:i pulley_id:t",
  valuation_prices: "org_id:t valuation_id:t stock_class_id:t price_per_share:t",
  valuation_events: "id:t org_id:t valuation_id:t kind:t event_date:t description:t document_id:t reverses_event_id:t created_by:t created_at:i",
  commands: "id:t org_id:t type:t idempotency_key_id:t request_sha256:t actor_kind:t actor_user_id:t auth_method:t note:t reverses_command_id:t expected_ledger_seq:i declared_tx_count:i first_seq:i last_seq:i result:t created_at:i",
  securities: "id:t org_id:t family:t subtype:t stakeholder_id:t stock_class_id:t stock_plan_id:t display_id:t origin_command_id:t parent_security_id:t created_at:i pulley_id:t",
  transactions: "id:t org_id:t seq:i command_id:t type:t effective_date:t security_id:t stakeholder_id:t stock_class_id:t stock_plan_id:t valuation_id:t quantity:t amount:t currency:t payload:t payload_version:i payload_sha256:t reverses_tx_id:t supersedes_tx_id:t source:t recorded_at:i recorded_by:t prev_hash:t chain_hash:t pulley_ref:t",
  command_dependencies: "org_id:t command_id:t depends_on_command_id:t kind:t",
  stakeholder_merge_link_moves: "command_id:t org_id:t kind:t row_id:t action:t",
  exercise_requests: "id:t org_id:t request_number:i security_id:t stakeholder_id:t requested_by:t quantity:t iso_quantity:t nso_quantity:t exercise_price:t fmv_per_share:t valuation_id:t estimated_withholding:t total_cost:t currency:t payment_method:t status:t pulley_status:t holder_details:t acknowledgement:t notice_document_id:t decided_by:t decided_at:i decision_note:t payment_due_date:t payment_received_on:t exercise_date:t completed_command_id:t cancelled_by:t cancelled_at:i cancel_note:t version:i created_at:i updated_at:i pulley_id:t",
  scheduled_terminations: "id:t org_id:t stakeholder_id:t termination_date:t termination_type:t vesting_stop_date:t request:t request_sha256:t status:t applied_command_id:t cancelled_by:t cancelled_at:i cancel_note:t created_by:t version:i created_at:i updated_at:i pulley_id:t",
  certificates: "id:t org_id:t security_id:t certificate_number:t status:t issued_date:t cancelled_date:t cancel_reason:t document_id:t signatories:t legends:t rendering_note:t version:i created_at:i updated_at:i pulley_id:t",
  election_83b_records: "id:t org_id:t security_id:t status:t transfer_date:t due_date:t filed_date:t proof_document_id:t supersedes_id:t recorded_by:t created_at:i pulley_id:t",
  document_links: "id:t org_id:t document_id:t role:t security_id:t stakeholder_id:t stock_plan_id:t stock_class_id:t valuation_id:t exercise_request_id:t transaction_id:t created_by:t created_at:i revoked_at:i revoked_by:t revoke_reason:t",
  document_import_links: "id:t org_id:t document_id:t role:t import_batch_id:t created_by:t created_at:i revoked_at:i revoked_by:t revoke_reason:t",
  cap_table_snapshots: "id:t org_id:t kind:t as_of_date:t ledger_seq:i ledger_head_hash:t engine_version:t summary:t document_id:t sha256:t note:t created_by:t created_at:i",
  expiry_runs: "id:i org_id:t local_date:t candidates:t created_at:i confirmation:t confirmed_at:i confirmed_by:t org_seq:i",
  import_runs: "id:t source_system:t status:t file_hashes:t as_of_date:t plan_sha256:t counts:t created_by:t org_id:t error_message:t timezone:t jurisdiction:t fiscal_year_end:t attempt_id:t attempt_expires_at:i created_at:i updated_at:i console_organization_id:t",
  payment_instruction_proposals: "org_id:t id:t details:t status:t proposed_by:t proposed_at:i decided_by:t decided_at:i decision_note:t version:i",
  payment_instructions: "org_id:t details:t updated_by:t updated_at:i version:i",
  esign_templates: "id:t org_id:t name:t fields:t page_count:i source_sha256:t esign_template_id:t created_by:t created_at:i updated_by:t updated_at:i archived_at:i version:i",
  esign_envelopes: "id:t org_id:t security_id:t envelope_id:t template_id:t document_id:t parties:t company_signatory_id:t status:t tasks:t expires_on:t requested_by:t sent_at:i checked_at:i check_error:t finished_at:i signed_document_id:t certificate_sha256:t resolution_note:t version:i",
  signature_requests: "id:t org_id:t security_id:t exercise_request_id:t document_id:t signer_role:t signer_name:t signer_email:t status:t method:t evidence:t evidence_sha256:t signed_at:i resolved_by:t resolved_at:i resolution_note:t version:i created_at:i updated_at:i pulley_id:t esign_envelope_id:t last_reminder_at:i",
  esign_signing_links: "org_id:t signature_request_id:t esign_envelope_id:t task_id:t notification_id:t sent_at:i",
  esign_executions: "org_id:t esign_envelope_id:t status:t transaction_id:t refusal_code:t refusal_message:t recorded_at:i",
  esign_packets: "id:t org_id:t security_id:t parties:t page_count:i byte_size:i sha256:t fields:t esign_template_id:t connection_version:i created_by:t created_at:i expires_at:i esign_envelope_id:t sent_via:t version:i",
  esign_packet_documents: "packet_id:t position:i org_id:t document_id:t template_id:t first_page:i page_count:i signed_document_id:t",
  esign_editor_sessions: "org_id:t id:t purpose:t document_id:t template_id:t packet_id:t source_sha256:t page_count:i connection_version:i created_by:t created_at:i expires_at:i used_at:i",
  esign_send_attempts: "id:t org_id:t packet_id:t request_sha256:t request:t expires_on:t created_at:i",
  notifications: "id:t org_id:t type:t to_email:t to_name:t template_version:i params:t dedupe_key:t message_id:t related_type:t related_id:t status:t held_reason:t attempts:i next_attempt_at:i lease_token:t lease_until:i last_error:t sent_at:i released_by:t released_at:i imported_at:i created_at:i updated_at:i",
  notification_attempts: "notification_id:t org_id:t attempt_no:i lease_token:t started_at:i finished_at:i outcome:t error:t provider_message_id:t",
  seen_members: "org_id:t user_id:t email:t display_name:t app_role:t org_role:t first_seen_at:i last_seen_at:i access_changed_at:i left_at:i",
  portal_visits: "org_id:t user_id:t email:t first_visit_at:i privacy_notice_document_id:t left_at:i",
  approved_staff_lists: "org_id:t version:i updated_by:t updated_at:i",
  approved_staff: "org_id:t email:t app_role:t org_role:t user_id:t created_at:i updated_at:i",
  company_tax_settings: "org_id:t box6:t disclosure_text:t disclosure_version:t disclosure_sha256:t version:i updated_by:t updated_at:i",
  tax_form_consents: "id:t org_id:t stakeholder_id:t action:t disclosure_version:t disclosure_sha256:t user_id:t created_at:i",
  tax_form_records: "id:t org_id:t tax_year:i stakeholder_id:t exercise_transaction_id:t command_id:t option_security_id:t resulting_security_id:t account_number:t status:t corrects_id:t zeroed:i content:t tin_last4:t non_us:i checks:t copy_b_document_id:t delivery:t notified_at:i mailed_at:i mailed_by:t created_at:i issued_at:i issued_by:t version:i",
  tax_form_uploads: "id:t org_id:t tax_year:i kind:t record_count:i state:t receipt_id:t note:t created_by:t created_at:i updated_by:t updated_at:i version:i",
  tax_form_upload_records: "org_id:t upload_id:t record_id:t result:t settled_note:t settled_by:t settled_at:i",
  tax_year_marks: "org_id:t tax_year:i note:t kept:t named_holders:t marked_by:t marked_at:i accepted_by:t accepted_at:i accepted_note:t version:i",
  audit_events: "id:i occurred_at:i org_id:t actor_kind:t actor_user_id:t actor_email:t auth_method:t action:t target_type:t target_id:t result:t reason:t ip:t user_agent:t request_id:t details:t console_organization_id:t org_seq:i",
};

export type ColumnType = "t" | "i" | "r";

/** A table's columns, in the schema's order, with their types. */
export function archiveColumns(table: string): ReadonlyMap<string, ColumnType> | undefined {
  const spec = COLUMNS[table];
  if (spec === undefined) return undefined;
  return new Map(spec.split(" ").map((entry) => {
    const [name, type] = entry.split(":") as [string, ColumnType];
    return [name, type];
  }));
}
