-- Never copy a session, invite, hand, answer or user-supplied narrative.
CREATE TABLE safety_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter uuid NOT NULL REFERENCES players ON DELETE CASCADE,
  subject uuid NOT NULL REFERENCES players ON DELETE CASCADE,
  circle uuid REFERENCES circles ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('member','title','profile')),
  reason text NOT NULL CHECK (reason IN ('name','harassment','spam','unsafe')),
  evidence text NOT NULL CHECK (char_length(evidence) BETWEEN 1 AND 48),
  filed bigint NOT NULL,
  CHECK ((kind='profile') = (circle IS NULL)),
  CHECK (reporter <> subject)
);
CREATE UNIQUE INDEX safety_duplicate ON safety_reports
  (reporter,subject,circle,kind,(filed / 3600000)) NULLS NOT DISTINCT;
CREATE INDEX safety_subject ON safety_reports(subject);
CREATE INDEX safety_group ON safety_reports(circle);
CREATE INDEX safety_queue ON safety_reports(filed,id);

-- The database login attributes each decision. Erasure severs the case link.
CREATE TABLE safety_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report uuid UNIQUE REFERENCES safety_reports ON DELETE SET NULL,
  reviewer name NOT NULL DEFAULT session_user,
  decided timestamptz NOT NULL DEFAULT clock_timestamp(),
  decision text NOT NULL CHECK (decision IN ('dismiss','remove','reset-title','reset-profile'))
);

CREATE TABLE safety_removals (
  circle uuid REFERENCES circles ON DELETE CASCADE,
  player uuid REFERENCES players ON DELETE CASCADE,
  PRIMARY KEY (circle,player)
);
CREATE INDEX safety_removed_player ON safety_removals(player);

CREATE TABLE safety_limits (
  player uuid REFERENCES players ON DELETE CASCADE,
  category text NOT NULL CHECK (category IN ('reports','requests','names','groups','invites','removals')),
  bucket bigint NOT NULL,
  attempts integer NOT NULL,
  PRIMARY KEY (player,category)
);
