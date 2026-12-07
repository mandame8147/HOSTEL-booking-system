# Use case diagram

```mermaid
flowchart LR
    Student([Student])
    Sponsor([Sponsor])
    Warden([Warden])
    Finance([Finance Officer])
    Dean([Dean])
    Daraja([M-PESA Daraja])
    Stripe([Stripe])

    subgraph MUST Hostel Booking System
      Register[Register / sign in]
      Browse[Browse and filter rooms]
      Reserve[Reserve room]
      Pay[Pay in full or partially]
      Cancel[Cancel reservation]
      Receipt[View confirmation / download receipt]
      Monitor[View linked student bookings]
      Rooms[Manage rooms]
      Occupancy[Check in / check out]
      Verify[Verify bank / cash transaction]
      Reconcile[Reconcile M-PESA]
      FinanceExport[Export transaction CSV]
      Reports[View occupancy, revenue, semester reports]
      ReportExport[Export report CSV / PDF]
      Audit[Review audit log]
      Notify[Receive email / SMS notification]
    end

    Student --> Register
    Student --> Browse
    Student --> Reserve
    Student --> Pay
    Student --> Cancel
    Student --> Receipt
    Sponsor --> Monitor
    Warden --> Rooms
    Warden --> Occupancy
    Finance --> Verify
    Finance --> Reconcile
    Finance --> FinanceExport
    Dean --> Reports
    Dean --> ReportExport
    Dean --> Audit
    Daraja --> Pay
    Daraja --> Reconcile
    Stripe --> Pay
    Student -.-> Notify
    Sponsor -.-> Notify
```
