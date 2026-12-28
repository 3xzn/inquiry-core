import {randomUUID} from 'node:crypto'
import {version} from '../domain/schema.js'
// Keep the index predicate identical to the incremental read predicate.
// Existing files without this optional index can use the same range query.
export const affectsProjection=`(json_extract(body,'$.op')='amend'
  OR (json_extract(body,'$.op')='judge' AND json_extract(body,'$.args.prev') IS NOT NULL)
  OR json_extract(body,'$.args.kind')='precedes')`

export function install(db,layout,space=null,owner=null) {
  db.exec(`
    CREATE TABLE ic_space(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      space TEXT,owner TEXT,epoch TEXT NOT NULL,protocol TEXT NOT NULL CHECK(protocol='0.6'),
      layout INTEGER NOT NULL CHECK(layout IN(1,7)), UNIQUE(space,protocol)) STRICT;
    CREATE TABLE ic_log(seq INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,space TEXT NOT NULL,
      protocol TEXT NOT NULL,body TEXT NOT NULL,
      FOREIGN KEY(space,protocol) REFERENCES ic_space(space,protocol),
      CHECK(json_extract(body,'$.v') IS protocol AND json_extract(body,'$.id') IS id AND json_extract(body,'$.seq') IS seq)) STRICT;
    CREATE TABLE ic_index(kind TEXT,k TEXT,id TEXT NOT NULL REFERENCES ic_log(id),PRIMARY KEY(kind,k)) STRICT;
    CREATE TABLE ic_link(id TEXT REFERENCES ic_log(id),ord INTEGER,ref TEXT NOT NULL REFERENCES ic_log(id),
      PRIMARY KEY(id,ord)) STRICT;
    CREATE TABLE ic_receipt(k TEXT PRIMARY KEY,body TEXT NOT NULL,id TEXT NOT NULL REFERENCES ic_log(id)) STRICT;
    CREATE TABLE ic_access(ticket TEXT PRIMARY KEY,binding TEXT UNIQUE NOT NULL,body TEXT NOT NULL) STRICT;
  `)
  installLookupIndexes(db)
  db.prepare('INSERT INTO ic_space VALUES(1,?,?,?,?,?)').run(space,owner,randomUUID(),version,layout)
}

export function installLookupIndexes(db){
  db.exec(`
    CREATE INDEX IF NOT EXISTS ic_changes ON ic_log(seq) WHERE ${affectsProjection};
    CREATE INDEX ic_reverse ON ic_link(ref,id);
    -- A candidate index, not a semantic decision. The domain code checks the
    -- entire pair, including ambiguity. Attach to link zero so rebuilds and
    -- earlier writers populate it too. Preserve every author's event id.
    CREATE TRIGGER ic_order_pair AFTER INSERT ON ic_link
    WHEN NEW.ord=0 AND (SELECT json_extract(body,'$.args.kind') FROM ic_log WHERE id=NEW.id)='precedes'
    BEGIN
      INSERT INTO ic_index(kind,k,id)
      SELECT 'pair:'||json_array(
        max(j.value->>'id') FILTER (WHERE j.value->>'as'='from'),
        max(j.value->>'id') FILTER (WHERE j.value->>'as'='to')
      ),NEW.id,NEW.id
      FROM ic_log l,json_each(l.body,'$.args.links') j WHERE l.id=NEW.id;
    END;
  `)
}
