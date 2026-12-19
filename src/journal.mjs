import { DatabaseSync } from 'node:sqlite'
export class Journal {
  constructor(path) {
    this.db = new DatabaseSync(path)
    this.db.exec(`PRAGMA journal_mode=WAL;PRAGMA busy_timeout=3000;PRAGMA secure_delete=ON;
  CREATE TABLE IF NOT EXISTS log(id TEXT PRIMARY KEY,kind TEXT,ts INTEGER,data TEXT);
  CREATE INDEX IF NOT EXISTS kind_idx ON log(kind);`)
  }
  prune(now) {
    this.db.prepare('delete from log where ts<?').run(now - 604800000)
  }
  get(id, kind) {
    const row = this.db.prepare('select data from log where id=? and kind=?').get(id, kind)
    if (!row) throw Error('unknown id')
    return JSON.parse(row.data)
  }
  list(kind) {
    return this.db
      .prepare('select data from log where kind=? order by rowid')
      .all(kind)
      .map((r) => JSON.parse(r.data))
  }
  save(kind, x, insert = false) {
    this.db
      .prepare(
        'insert into log values(?,?,?,?)' +
          (insert
            ? ''
            : ' on conflict(id) do update set data=excluded.data where log.kind=excluded.kind'),
      )
      .run(x.id, kind, x.created_at, JSON.stringify(x))
    return x
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const v = fn()
      this.db.exec('COMMIT')
      return v
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  close() {
    this.db.close()
  }
}
