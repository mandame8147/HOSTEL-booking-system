const db = require('../db/connection');

function recordAudit(actorId, action, entityType, entityId, details = {}) {
  db.prepare(`
    INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(actorId || null, action, entityType, String(entityId), JSON.stringify(details));
}

module.exports = { recordAudit };
