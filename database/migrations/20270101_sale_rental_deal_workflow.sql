-- BhairavMati Analytics: core Sale and Rental deal workflow schema
-- Review and execute once in the existing TiDB database (soundbox).
-- Uses re_ prefixes and does not alter SoundBox's existing non-real-estate tables.

CREATE TABLE IF NOT EXISTS re_customers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  customer_code VARCHAR(64) NULL,
  customer_type VARCHAR(32) NOT NULL DEFAULT 'INDIVIDUAL',
  full_name VARCHAR(200) NOT NULL,
  phone VARCHAR(32) NULL,
  alternate_phone VARCHAR(32) NULL,
  email VARCHAR(255) NULL,
  address TEXT NULL,
  city VARCHAR(120) NULL,
  notes TEXT NULL,
  customer_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_re_customers_org_name (organization_id, full_name),
  KEY idx_re_customers_org_phone (organization_id, phone)
);

CREATE TABLE IF NOT EXISTS re_employees (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  branch_id BIGINT UNSIGNED NULL,
  department_id BIGINT UNSIGNED NULL,
  employee_code VARCHAR(64) NULL,
  full_name VARCHAR(200) NOT NULL,
  phone VARCHAR(32) NULL,
  alternate_phone VARCHAR(32) NULL,
  email VARCHAR(255) NULL,
  designation VARCHAR(120) NULL,
  employment_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  date_of_joining DATE NULL,
  reporting_employee_id BIGINT UNSIGNED NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_re_employees_org_status (organization_id, employment_status)
);

CREATE TABLE IF NOT EXISTS re_deal_stages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  deal_type VARCHAR(16) NOT NULL,
  stage_code VARCHAR(48) NOT NULL,
  stage_name VARCHAR(100) NOT NULL,
  stage_order INT NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  is_terminal TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_deal_stage_type_code (deal_type, stage_code),
  KEY idx_re_deal_stage_type_order (deal_type, is_active, stage_order)
);

INSERT INTO re_deal_stages (deal_type,stage_code,stage_name,stage_order,is_active,is_terminal)
SELECT s.deal_type,s.stage_code,s.stage_name,s.stage_order,1,s.is_terminal
FROM (
  SELECT 'SALE' deal_type,'LEAD_RECEIVED' stage_code,'Lead Received' stage_name,10 stage_order,0 is_terminal UNION ALL
  SELECT 'SALE','QUALIFICATION','Qualification',20,0 UNION ALL
  SELECT 'SALE','SITE_VISIT','Site Visit',30,0 UNION ALL
  SELECT 'SALE','NEGOTIATION','Negotiation',40,0 UNION ALL
  SELECT 'SALE','TOKEN_RECEIVED','Token Received',50,0 UNION ALL
  SELECT 'SALE','DOCUMENTATION','Documentation',60,0 UNION ALL
  SELECT 'SALE','COMPLETED','Completed',70,1 UNION ALL
  SELECT 'SALE','LOST','Lost',90,1 UNION ALL
  SELECT 'SALE','CANCELLED','Cancelled',100,1 UNION ALL
  SELECT 'RENTAL','LEAD_RECEIVED','Lead Received',10,0 UNION ALL
  SELECT 'RENTAL','QUALIFICATION','Qualification',20,0 UNION ALL
  SELECT 'RENTAL','PROPERTY_VISIT','Property Visit',30,0 UNION ALL
  SELECT 'RENTAL','NEGOTIATION','Negotiation',40,0 UNION ALL
  SELECT 'RENTAL','DOCUMENTATION','Documentation',50,0 UNION ALL
  SELECT 'RENTAL','AGREEMENT','Agreement',60,0 UNION ALL
  SELECT 'RENTAL','COMPLETED','Completed',70,1 UNION ALL
  SELECT 'RENTAL','LOST','Lost',90,1 UNION ALL
  SELECT 'RENTAL','CANCELLED','Cancelled',100,1
) s
WHERE NOT EXISTS (
  SELECT 1 FROM re_deal_stages d
  WHERE d.deal_type=s.deal_type AND d.stage_code=s.stage_code
);

CREATE TABLE IF NOT EXISTS re_deals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  deal_code VARCHAR(64) NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  property_id BIGINT UNSIGNED NOT NULL,
  site_area_id BIGINT UNSIGNED NULL,
  deal_type VARCHAR(16) NOT NULL,
  current_stage_id BIGINT UNSIGNED NOT NULL,
  deal_status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  assigned_employee_id BIGINT UNSIGNED NOT NULL,
  primary_agent_id BIGINT UNSIGNED NOT NULL,
  agreed_amount DECIMAL(18,2) NULL,
  opened_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_deals_org_code (organization_id, deal_code),
  KEY idx_re_deals_org_type (organization_id, deal_type, deleted_at),
  KEY idx_re_deals_property (organization_id, property_id),
  KEY idx_re_deals_customer (organization_id, customer_id),
  KEY idx_re_deals_employee (organization_id, assigned_employee_id),
  KEY idx_re_deals_agent (organization_id, primary_agent_id)
);

CREATE TABLE IF NOT EXISTS re_deal_stage_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  deal_id BIGINT UNSIGNED NOT NULL,
  from_stage_id BIGINT UNSIGNED NULL,
  to_stage_id BIGINT UNSIGNED NOT NULL,
  changed_by BIGINT UNSIGNED NULL,
  change_reason VARCHAR(2000) NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_re_deal_stage_history_deal (deal_id, changed_at)
);

CREATE TABLE IF NOT EXISTS re_deal_agents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  deal_id BIGINT UNSIGNED NOT NULL,
  agent_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(32) NOT NULL DEFAULT 'PRIMARY',
  assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_deal_agent_role (deal_id, agent_id, role),
  KEY idx_re_deal_agents_agent (agent_id)
);

CREATE TABLE IF NOT EXISTS re_deal_activities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  deal_id BIGINT UNSIGNED NOT NULL,
  activity_type VARCHAR(48) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  performed_by BIGINT UNSIGNED NULL,
  activity_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_re_deal_activities_deal (deal_id, activity_at)
);

-- One current lock row per resource. Reuse it on re-allocation; retain all
-- allocation/release events in re_deal_resource_lock_history.
CREATE TABLE IF NOT EXISTS re_deal_resource_active_locks (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  resource_type VARCHAR(16) NOT NULL,
  resource_id BIGINT UNSIGNED NOT NULL,
  deal_id BIGINT UNSIGNED NULL,
  lock_status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  locked_at TIMESTAMP NULL,
  released_at TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_deal_resource_lock (organization_id, resource_type, resource_id),
  KEY idx_re_deal_resource_lock_deal (organization_id, deal_id, lock_status)
);

CREATE TABLE IF NOT EXISTS re_deal_resource_lock_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NULL,
  resource_type VARCHAR(16) NOT NULL,
  resource_id BIGINT UNSIGNED NOT NULL,
  deal_id BIGINT UNSIGNED NOT NULL,
  action VARCHAR(24) NOT NULL,
  action_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason VARCHAR(500) NULL,
  PRIMARY KEY (id),
  KEY idx_re_deal_lock_history_resource (organization_id, resource_type, resource_id, action_at),
  KEY idx_re_deal_lock_history_deal (deal_id, action_at)
);

-- Area eligibility mapping used by agent allocation.
CREATE TABLE IF NOT EXISTS re_agent_area_mapping (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organization_id BIGINT UNSIGNED NOT NULL,
  agent_id BIGINT UNSIGNED NOT NULL,
  site_area_id BIGINT UNSIGNED NOT NULL,
  assigned_from DATE NULL,
  assigned_until DATE NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_re_agent_area (organization_id, agent_id, site_area_id),
  KEY idx_re_agent_area_eligibility (organization_id, site_area_id, is_active)
);
