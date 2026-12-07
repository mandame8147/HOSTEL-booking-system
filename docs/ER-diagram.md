# Entity relationship diagram

```mermaid
erDiagram
    USERS {
      int id PK
      string name
      string email UK
      string password_hash
      string role
      int linked_student_id FK
      string phone
    }
    HOSTELS {
      int id PK
      string name UK
      string gender_block
      string description
    }
    ROOMS {
      int id PK
      int hostel_id FK
      string room_number
      int price_per_semester
      int capacity
      string amenities
      boolean is_active
    }
    BOOKINGS {
      int id PK
      string booking_ref UK
      int student_id FK
      int room_id FK
      string status
      int total_amount
      int paid_amount
      date semester_start
      datetime hold_expires_at
      datetime checked_in_at
      datetime cancelled_at
      int refund_amount
    }
    TRANSACTIONS {
      int id PK
      int booking_id FK
      string provider
      string kind
      int amount
      string status
      string provider_reference
      string checkout_request_id
      string bank_reference
      json raw_payload
    }
    ROOM_OCCUPANTS {
      int id PK
      int room_id FK
      int student_id FK
      datetime checked_in_at
      datetime checked_out_at
    }
    NOTIFICATIONS {
      int id PK
      int user_id FK
      string channel
      string event_type
      string recipient
      string status
    }
    AUDIT_LOGS {
      int id PK
      int actor_id FK
      string action
      string entity_type
      string entity_id
      json details
    }
    USERS ||--o{ USERS : sponsors
    HOSTELS ||--o{ ROOMS : contains
    USERS ||--o{ BOOKINGS : reserves
    ROOMS ||--o{ BOOKINGS : reserved_for
    BOOKINGS ||--o{ TRANSACTIONS : paid_by
    ROOMS ||--o{ ROOM_OCCUPANTS : occupied_by
    USERS ||--o{ ROOM_OCCUPANTS : checks_in
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ AUDIT_LOGS : performs
```
