export const FISCAL_FIRM_DDL = `
CREATE TABLE IF NOT EXISTS fiscal_firms (
  workspace_id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL UNIQUE,
  verified_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verification_ref TEXT NOT NULL CHECK(trim(verification_ref)<>''), revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS fiscal_company_grants (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, company_id TEXT NOT NULL,
  member_id TEXT NOT NULL, user_id TEXT NOT NULL, granted_by TEXT NOT NULL CHECK(granted_by<>user_id),
  can_approve INTEGER NOT NULL, granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT, revoked_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS fiscal_company_grants_active
 ON fiscal_company_grants(workspace_id,company_id,member_id) WHERE revoked_at IS NULL;
CREATE TRIGGER IF NOT EXISTS fiscal_member_removed AFTER DELETE ON workspace_members BEGIN
 UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP WHERE member_id=OLD.id AND revoked_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS fiscal_member_updated AFTER UPDATE ON workspace_members
WHEN (OLD.id,OLD.user_id,OLD.email,OLD.workspace_id,OLD.status,OLD.role,OLD.access_scope)
 IS NOT (NEW.id,NEW.user_id,NEW.email,NEW.workspace_id,NEW.status,NEW.role,NEW.access_scope) BEGIN
 UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP WHERE member_id=OLD.id AND revoked_at IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS fiscal_scope_removed AFTER DELETE ON company_member_access BEGIN
 UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP WHERE revoked_at IS NULL
   AND member_id=OLD.member_id AND company_id=OLD.company_id;
END;
CREATE TRIGGER IF NOT EXISTS fiscal_scope_updated AFTER UPDATE ON company_member_access
WHEN (OLD.member_id,OLD.user_id,OLD.company_id,OLD.role_override)
 IS NOT (NEW.member_id,NEW.user_id,NEW.company_id,NEW.role_override) BEGIN
 UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP WHERE revoked_at IS NULL
   AND ((member_id=OLD.member_id AND company_id=OLD.company_id) OR (member_id=NEW.member_id AND
     (company_id=NEW.company_id OR NOT EXISTS (SELECT 1 FROM company_member_access a
       WHERE a.member_id=NEW.member_id AND a.company_id=fiscal_company_grants.company_id))));
END;
CREATE TRIGGER IF NOT EXISTS fiscal_scope_added AFTER INSERT ON company_member_access BEGIN
 UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP WHERE revoked_at IS NULL
   AND member_id=NEW.member_id AND (company_id=NEW.company_id OR NOT EXISTS (
     SELECT 1 FROM company_member_access a WHERE a.member_id=NEW.member_id AND a.company_id=fiscal_company_grants.company_id));
END;
`;
