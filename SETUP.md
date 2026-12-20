# New Bharat Roadways — Admin + Staff Portal Setup

Website: `transport.lifelineapp.in`  ·  Portal: `transport.lifelineapp.in/admin`

Database aur login ke liye **Supabase** (free plan) use hota hai. Website Vercel pe hi rahegi.

## 1. Supabase project banayein (5 min)
1. https://supabase.com pe sign up karke **New project** banayein (Region: *Mumbai / ap-south-1*).
2. Left menu → **SQL Editor** → New query → `supabase/schema.sql` ka poora content paste karke **Run**.
3. **Authentication → Sign In / Providers → Email**:
   - **Confirm email = OFF** (zaroori — warna naya staff login nahi kar payega)
   - Email provider ON rahe.

## 2. Pehla admin (aap) banayein
SQL Editor mein ye run karein (apna mobile number aur naam daalein):

```sql
insert into public.staff_allowlist (email, full_name, phone, role)
values ('9XXXXXXXXX@staff.lifelineapp.in', 'Aapka Naam', '9XXXXXXXXX', 'admin');
```

Phir **Authentication → Users → Add user → Create new user**:
- Email: `9XXXXXXXXX@staff.lifelineapp.in` (same number)
- Password: apna strong password
- **Auto Confirm User** ✔

Ab aap `/admin` pe apne mobile number + password se login kar sakte hain.

## 3. Website ko database se jodein
Supabase → **Project Settings → API** se copy karein:
- **Project URL**
- **anon public** key  (⚠ `service_role` key kabhi mat daalna)

`js/config.js` mein paste karein:

```js
SUPABASE_URL: "https://xxxx.supabase.co",
SUPABASE_ANON_KEY: "eyJhbGciOi...",
```

GitHub pe commit karein → Vercel apne aap deploy kar dega.

## Kaun kya kar sakta hai

| Kaam | Admin | Staff | Customer (website) |
|---|---|---|---|
| Dashboard (gaadiyan road pe, 8h se update nahi hua alert) | ✔ | ✔ | — |
| Shipment add / edit, gaadi no. daalna | ✔ | ✔ | — |
| Shipment delete | ✔ | — | — |
| Gaadi ki location update (saare parcels ek saath) | ✔ | ✔ | — |
| Location update edit / delete | sab | sirf apne | — |
| Staff add / edit / delete / password reset | ✔ | — | — |
| Routes aur prices change | ✔ | — | dekh sakta hai |
| Notification bhejna (staff / customers / sabko) | ✔ | dekh sakta hai | dekh sakta hai |
| Phone numbers, address, branches | ✔ | — | dekh sakta hai |
| Parcel track (Tracking ID / Challan No.) | ✔ | ✔ | ✔ |

## Notes
- Staff ka **login ID = mobile number**. Andar se ye `number@staff.lifelineapp.in` ban jata hai — koi email nahi jaata.
- Staff delete karne pe wo login nahi kar payega; uske purane updates record mein rehte hain.
- Customer tracking page pe sirf safe info dikhti hai (receiver ka first name, status, location) — phone number ya amount nahi.
- Security database ki Row Level Security rules se hoti hai (`schema.sql` section 3), isliye anon key browser mein safe hai.
