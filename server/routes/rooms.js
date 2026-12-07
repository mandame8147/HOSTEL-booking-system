const express = require('express');
const { z } = require('zod');
const db = require('../db/connection');

const router = express.Router();
const filtersSchema = z.object({
  hostel: z.coerce.number().int().positive().optional(),
  gender: z.enum(['male', 'female', 'postgraduate']).optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  capacity: z.coerce.number().int().positive().optional(),
  available: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

router.get('/hostels', (req, res) => {
  const hostels = db.prepare(`
    SELECT h.id, h.name, h.gender_block, h.description,
      COUNT(r.id) AS room_count,
      SUM(CASE WHEN r.id IS NOT NULL AND (
        (SELECT COUNT(*) FROM room_occupants o WHERE o.room_id = r.id AND o.checked_out_at IS NULL) +
        (SELECT COUNT(*) FROM bookings b WHERE b.room_id = r.id
          AND b.status IN ('pending', 'paid', 'partially_paid') AND b.checked_in_at IS NULL
          AND (b.status = 'paid' OR datetime(b.hold_expires_at) > datetime('now')))
      ) < r.capacity THEN 1 ELSE 0 END) AS rooms_with_space
    FROM hostels h LEFT JOIN rooms r ON r.hostel_id = h.id AND r.is_active = 1
    GROUP BY h.id ORDER BY h.name
  `).all();
  res.json({ hostels });
});

router.get('/rooms', (req, res) => {
  const parsed = filtersSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid room filters' });
  const filters = parsed.data;
  if (filters.minPrice !== undefined && filters.maxPrice !== undefined && filters.minPrice > filters.maxPrice) {
    return res.status(400).json({ error: 'Minimum price cannot exceed maximum price' });
  }

  const where = ['r.is_active = 1'];
  const params = {};
  if (filters.hostel) { where.push('h.id = @hostel'); params.hostel = filters.hostel; }
  if (filters.gender) { where.push('h.gender_block = @gender'); params.gender = filters.gender; }
  if (filters.minPrice !== undefined) { where.push('r.price_per_semester >= @minPrice'); params.minPrice = filters.minPrice; }
  if (filters.maxPrice !== undefined) { where.push('r.price_per_semester <= @maxPrice'); params.maxPrice = filters.maxPrice; }
  if (filters.capacity) { where.push('r.capacity >= @capacity'); params.capacity = filters.capacity; }
  const occupiedSql = `((SELECT COUNT(*) FROM room_occupants o WHERE o.room_id = r.id AND o.checked_out_at IS NULL) +
    (SELECT COUNT(*) FROM bookings b WHERE b.room_id = r.id
      AND b.status IN ('pending', 'paid', 'partially_paid') AND b.checked_in_at IS NULL
      AND (b.status = 'paid' OR datetime(b.hold_expires_at) > datetime('now'))))`;
  if (filters.available === 'true') where.push(`${occupiedSql} < r.capacity`);
  if (filters.available === 'false') where.push(`${occupiedSql} >= r.capacity`);

  const offset = (filters.page - 1) * filters.limit;
  params.limit = filters.limit;
  params.offset = offset;
  const whereSql = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS count FROM rooms r JOIN hostels h ON h.id = r.hostel_id WHERE ${whereSql}`)
    .get(params).count;
  const rooms = db.prepare(`
    SELECT r.id, r.room_number, r.price_per_semester, r.capacity, r.amenities,
      h.id AS hostel_id, h.name AS hostel_name, h.gender_block,
      ${occupiedSql} AS occupancy
    FROM rooms r JOIN hostels h ON h.id = r.hostel_id
    WHERE ${whereSql}
    ORDER BY h.name, r.room_number LIMIT @limit OFFSET @offset
  `).all(params).map(room => ({
    ...room,
    amenities: JSON.parse(room.amenities),
    available_beds: Math.max(0, room.capacity - room.occupancy)
  }));
  res.json({ rooms, pagination: { page: filters.page, limit: filters.limit, total } });
});

router.get('/rooms/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid room id' });
  const room = db.prepare(`
    SELECT r.id, r.room_number, r.price_per_semester, r.capacity, r.amenities,
      h.id AS hostel_id, h.name AS hostel_name, h.gender_block, h.description AS hostel_description,
      ((SELECT COUNT(*) FROM room_occupants o WHERE o.room_id = r.id AND o.checked_out_at IS NULL) +
       (SELECT COUNT(*) FROM bookings b WHERE b.room_id = r.id
         AND b.status IN ('pending', 'paid', 'partially_paid') AND b.checked_in_at IS NULL
         AND (b.status = 'paid' OR datetime(b.hold_expires_at) > datetime('now')))) AS occupancy
    FROM rooms r JOIN hostels h ON h.id = r.hostel_id
    WHERE r.id = ? AND r.is_active = 1
  `).get(id);
  if (!room) return res.status(404).json({ error: 'Room not found' });
  return res.json({
    room: { ...room, amenities: JSON.parse(room.amenities), available_beds: Math.max(0, room.capacity - room.occupancy) }
  });
});

module.exports = router;
