-- Run as owner on the trusted application search_path. Supply existing,
-- separate role names as psql variables. No logins or memberships created.
BEGIN;
GRANT SELECT(id,kind,reason,filed) ON safety_reports TO :"triage";
GRANT SELECT(report) ON safety_reviews TO :"triage";

GRANT SELECT(id,kind,reason,filed,subject,reporter,evidence,circle) ON safety_reports TO :"reviewer";
GRANT SELECT(report,decision,decided,reviewer), INSERT(report,decision) ON safety_reviews TO :"reviewer";

-- A remedies login also needs reviewer. No session digest or recovery code.
GRANT SELECT(id,name,practice), UPDATE(name) ON players TO :"remedies";
GRANT INSERT(circle,player) ON safety_removals TO :"remedies";
GRANT SELECT(id,title,mode,state,invite,expires), UPDATE(state,title,invite,expires)
  ON circles TO :"remedies", :"upgrade";
GRANT SELECT(player,circle), DELETE ON memberships TO :"remedies", :"upgrade";
GRANT SELECT(player,home), UPDATE(home) ON sessions TO :"remedies", :"upgrade";
GRANT SELECT(circle_id,verdict), UPDATE(verdict) ON highlights TO :"remedies", :"upgrade";
GRANT EXECUTE ON FUNCTION highlight_leave(uuid,uuid) TO :"remedies", :"upgrade";
GRANT SELECT(low_id,high_id,actor,status) ON friendships TO :"upgrade";

GRANT SELECT(id,filed), DELETE ON safety_reports TO :"retention";
GRANT SELECT(report) ON safety_reviews TO :"retention";
COMMIT;
