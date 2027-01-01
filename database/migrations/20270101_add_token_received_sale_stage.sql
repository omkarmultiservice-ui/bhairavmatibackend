-- Add Token Received to the existing Sale deal workflow.
-- Safe to execute more than once. Existing Rental stages are unchanged.
UPDATE re_deal_stages
SET stage_order = CASE
  WHEN stage_code = 'DOCUMENTATION' THEN 60
  WHEN stage_code = 'COMPLETED' THEN 70
  ELSE stage_order
END
WHERE deal_type = 'SALE'
  AND stage_code IN ('DOCUMENTATION', 'COMPLETED');

INSERT INTO re_deal_stages
  (deal_type, stage_code, stage_name, stage_order, is_active, is_terminal)
SELECT 'SALE', 'TOKEN_RECEIVED', 'Token Received', 50, 1, 0
WHERE NOT EXISTS (
  SELECT 1
  FROM re_deal_stages
  WHERE deal_type = 'SALE' AND stage_code = 'TOKEN_RECEIVED'
);
