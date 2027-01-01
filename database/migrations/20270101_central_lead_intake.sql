-- Centralised Lead Intake Engine
-- Review and execute in TiDB after confirming the target database.
-- Does not alter the existing re_customers or re_deals tables.
CREATE TABLE IF NOT EXISTS re_leads (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  lead_code VARCHAR(64) NULL,
  lead_name VARCHAR(200) NULL,
  mobile VARCHAR(32) NULL,
  mobile_normalized VARCHAR(24) NULL,
  email VARCHAR(255) NULL,
  email_normalized VARCHAR(255) NULL,
  requirement_type VARCHAR(16) NOT NULL DEFAULT 'GENERAL',
  requirement_details JSON NULL,
  preferred_location VARCHAR(255) NULL,
  budget_min DECIMAL(18,2) NULL,
  budget_max DECIMAL(18,2) NULL,
  assigned_employee_id BIGINT UNSIGNED NULL,
  lead_status VARCHAR(24) NOT NULL DEFAULT 'NEW',
  first_received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_leads_org_code (organization_id, lead_code),
  KEY idx_re_leads_org_mobile (organization_id, mobile_normalized),
  KEY idx_re_leads_org_email (organization_id, email_normalized),
  KEY idx_re_leads_org_status (organization_id, lead_status, last_received_at),
  KEY idx_re_leads_org_assignee (organization_id, assigned_employee_id, lead_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS re_lead_sources (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  lead_id BIGINT UNSIGNED NOT NULL,
  source_code VARCHAR(32) NOT NULL,
  source_name VARCHAR(120) NULL,
  external_reference VARCHAR(191) NULL,
  campaign_code VARCHAR(120) NULL,
  source_metadata JSON NULL,
  received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_lead_source_external (organization_id, source_code, external_reference),
  KEY idx_re_lead_sources_lead (organization_id, lead_id, received_at),
  KEY idx_re_lead_sources_campaign (organization_id, source_code, campaign_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
