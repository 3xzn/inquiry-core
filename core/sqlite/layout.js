import {randomUUID} from 'node:crypto'
import {version} from '../domain/schema.js'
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
    CREATE INDEX ic_reverse ON ic_link(ref);
    CREATE TABLE ic_receipt(k TEXT PRIMARY KEY,body TEXT NOT NULL,id TEXT NOT NULL REFERENCES ic_log(id)) STRICT;
    CREATE TABLE ic_access(ticket TEXT PRIMARY KEY,binding TEXT UNIQUE NOT NULL,body TEXT NOT NULL) STRICT;
  `)
  db.prepare('INSERT INTO ic_space VALUES(1,?,?,?,?,?)').run(space,owner,randomUUID(),version,layout)
}

