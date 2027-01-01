CREATE TABLE IF NOT EXISTS re_property_approval_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  property_id BIGINT UNSIGNED NOT NULL,
  approver_agent_id BIGINT UNSIGNED NOT NULL,
  decision VARCHAR(20) NOT NULL,
  remarks VARCHAR(2000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_re_property_approval_history_property (organization_id, property_id, created_at),
  KEY idx_re_property_approval_history_approver (organization_id, approver_agent_id, created_at)
);
