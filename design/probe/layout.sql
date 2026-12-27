-- Draft additions on a disposable copy only. The migrator owns the version gate.
CREATE TABLE ic_log (
  space TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK(protocol IN ('0.1','0.2','0.3','0.4','0.5')),
  seq INTEGER NOT NULL CHECK(seq > 0),
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('owner','provider','agent')),
  via TEXT NOT NULL,
  op TEXT NOT NULL CHECK(op IN ('pin','say','judge','amend')),
  args TEXT NOT NULL CHECK(json_valid(args)),
  PRIMARY KEY(space,id), UNIQUE(space,seq)
) STRICT;
CREATE TABLE ic_receipt (
  space TEXT NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, via TEXT NOT NULL,
  request TEXT NOT NULL, body TEXT NOT NULL, event TEXT NOT NULL,
  PRIMARY KEY(space,actor,role,via,request),
  FOREIGN KEY(space,event) REFERENCES ic_log(space,id) ON DELETE CASCADE
) STRICT;
-- tuple is a canonical JSON list. No SQL NULL even when aspect is absent.
CREATE TABLE ic_index (
  space TEXT NOT NULL, family TEXT NOT NULL CHECK(family IN ('pin','judgment','edit','origin')),
  tuple TEXT NOT NULL, event TEXT NOT NULL,
  PRIMARY KEY(space,family,tuple),
  FOREIGN KEY(space,event) REFERENCES ic_log(space,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE ic_link (
  space TEXT NOT NULL, source TEXT NOT NULL, position INTEGER NOT NULL,
  kind TEXT NOT NULL, target TEXT NOT NULL,
  PRIMARY KEY(space,source,position),
  FOREIGN KEY(space,source) REFERENCES ic_log(space,id) ON DELETE CASCADE,
  FOREIGN KEY(space,target) REFERENCES ic_log(space,id)
) STRICT;
CREATE INDEX ic_impact ON ic_link(space,target,kind);
CREATE TABLE ic_delivery (
  space TEXT NOT NULL, destination TEXT NOT NULL, event TEXT NOT NULL,
  turn TEXT, state TEXT NOT NULL CHECK(state IN ('pending','reserved','attached','cancelled')),
  PRIMARY KEY(space,destination,event),
  FOREIGN KEY(space,event) REFERENCES ic_log(space,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE ic_space (
  space TEXT PRIMARY KEY, last_seq INTEGER NOT NULL DEFAULT 0,
  epoch INTEGER NOT NULL DEFAULT 1
) STRICT;
