# ERD: قاعدة البيانات

مخطط العلاقات بين مجموعات MongoDB، مأخوذ من الـ schemas بـ `src/database/schemas/` و`src/users/schemas/` و`src/auth/schemas/`. GitHub بيرسم المخطط لحاله.

- شرح البيانات وقرارات التصميم بالعربي: [README.md](../README.md) القسم 5
- شكل كل رد بالـ API: [API_CONTRACT.md](API_CONTRACT.md)

**كيف تقرأ الرموز:** `PK` المفتاح، `FK` بيأشّر على مجموعة تانية، `UK` قيمة ما بتتكرر. كل مستند فيه كمان `createdAt` و`updatedAt` (ما كتبناهم بالمخطط لحتى ما يزحم).

## المخطط الكامل

```mermaid
erDiagram
    USERS ||--o{ AUTH_SESSIONS : "signs in"
    USERS ||--o{ TRUCKS : "owns (driver)"
    USERS ||--o{ TRIPS : "drives"
    TRUCKS ||--o{ TRIPS : "used for"
    TRIPS ||--|{ STOPS : "embeds 2..6"
    CITIES ||--o{ STOPS : "is at"
    TRIPS |o--o{ TRIPS : "return of"
    USERS ||--o{ LOADS : "owns (shipper)"
    CITIES ||--o{ LOADS : "pickup / dropoff"
    LOADS ||--o{ REQUESTS : "asked for"
    LOADS |o--o| REQUESTS : "activeRequestId"
    TRIPS ||--o{ REQUESTS : "carries"
    STOPS ||--o{ REQUESTS : "pickup / dropoff stop"
    REQUESTS ||--o{ RATINGS : "rated (max 2)"
    USERS ||--o{ RATINGS : "gives / receives"

    USERS {
        ObjectId _id PK
        string email UK "lowercase"
        string passwordHash "scrypt, select false"
        enum role "admin | shipper | driver"
        string name
        string phone "E.164, null for admin"
        float ratingAvg "1..5 or null"
        int ratingCount "default 0"
    }

    AUTH_SESSIONS {
        ObjectId _id PK "sid inside the refresh token"
        ObjectId userId FK
        string refreshTokenHash "SHA-256, select false"
        date expiresAt "TTL index, auto delete"
    }

    CITIES {
        ObjectId _id PK
        string name "Arabic"
        string nameEn UK
        int corridorOrder "0 Latakia .. 5 Damascus"
    }

    TRUCKS {
        ObjectId _id PK
        ObjectId driverId FK
        enum type "open | covered | refrigerated"
        int capacityKg "100..40000"
        string plateNumber
    }

    TRIPS {
        ObjectId _id PK
        ObjectId driverId FK
        ObjectId truckId FK
        int capacityKg "copied from truck"
        int pricePerKg
        array stops "embedded STOPS"
        enum status "scheduled | in_progress | completed | cancelled"
        ObjectId returnOfTripId FK "null if not a return trip"
        ObjectId originCityId FK "copy of first stop"
        ObjectId destinationCityId FK "copy of last stop"
        date departureTime "copy of first stop time"
    }

    STOPS {
        ObjectId _id PK "embedded in TRIPS.stops"
        int order "0, 1, 2 in travel order"
        ObjectId cityId FK
        date expectedTime
    }

    LOADS {
        ObjectId _id PK
        ObjectId ownerId FK "shipper"
        string productType
        int weightKg "1..40000"
        ObjectId pickupCityId FK
        ObjectId dropoffCityId FK
        date readyTime
        string notes "max 300, nullable"
        enum status "open | matched | delivered | cancelled"
        ObjectId activeRequestId FK "pending or accepted request, nullable"
    }

    REQUESTS {
        ObjectId _id PK "model TransportRequest"
        ObjectId loadId FK
        ObjectId tripId FK
        ObjectId shipperId FK "copy of load owner"
        ObjectId driverId FK "copy of trip driver"
        ObjectId pickupStopId FK "STOPS._id"
        ObjectId dropoffStopId FK "STOPS._id"
        int pickupOrder "copy of stop order"
        int dropoffOrder "copy of stop order"
        string productType "copy of load"
        int weightKg "copy of load"
        int pricePerKg "frozen at creation"
        int totalPrice "frozen at creation"
        enum status "pending | accepted | rejected | delivered | cancelled"
        string deliveryCode "6 digits, select false"
        int deliveryAttempts "select false"
        date deliveryAttemptsWindowStart "select false"
        date acceptedAt
        date deliveredAt
    }

    RATINGS {
        ObjectId _id PK
        ObjectId requestId FK
        ObjectId fromUserId FK
        ObjectId toUserId FK
        int score "1..5"
        string comment "max 300, nullable"
    }
```

## العلاقات بكلمة

| العلاقة | النوع | ملاحظة |
| --- | --- | --- |
| مستخدم ← جلسات دخول | واحد لكتير | كل جهاز مسجّل دخول إله جلسة، وبتنحذف لحالها لما تخلص |
| سواق ← شاحنات ← رحلات | واحد لكتير | الرحلة بتنسخ `capacityKg` من الشاحنة لحظة إنشائها |
| رحلة ← محطات | واحد لكتير (2 لـ 6) | **مضمّنة** جوّا الرحلة، مش مجموعة لحالها |
| رحلة ← رحلة عودة | اختياري | `returnOfTripId` بيأشّر على الرحلة الأصلية |
| صاحب حمولة ← حمولات | واحد لكتير | |
| حمولة ← طلبات | واحد لكتير | الحمولة ممكن ينطلبلها أكتر من مرة عبر الوقت (بعد رفض أو إلغاء)، بس **طلب واحد فعّال** بنفس الوقت (`activeRequestId`) |
| رحلة ← طلبات | واحد لكتير | الطلبات المقبولة والمسلّمة هي اللي بتحجز السعة |
| طلب ← تقييمات | واحد لـ 2 بالأكتر | صاحب الحمولة بيقيّم السواق، والسواق بيقيّم صاحب الحمولة |

## ليش التصميم هيك؟ (للنقاش)

**1. المحطات مضمّنة بالرحلة (embedded).**
المحطات دايماً بتنقرأ مع الرحلة، وما إلها معنى لحالها. هيك المطابقة والسعة بيقرأوا مستند واحد بدون join. وما في رحلة ممكن تكون فيها أكتر من 6 محطات (عدد مدن الممر)، فالمستند ما بيكبر بلا حدود.

**2. باقي العلاقات مراجع (references).**
الحمولات والطلبات والتقييمات بتتغير وبتنقرأ لحالها ("طلباتي"، "الطلبات الواردة")، فكل وحدة بمجموعة.

**3. حقول منسوخة عن قصد (denormalization).**

| الحقل | منسوخ من | ليش |
| --- | --- | --- |
| `TRIPS.capacityKg` | الشاحنة | تعديل الشاحنة بعدين ما بيخرب رحلات قائمة |
| `TRIPS.originCityId`، `destinationCityId`، `departureTime` | أول وآخر محطة | لحتى ننفهرسهم ونبحث فيهم مباشرة |
| `REQUESTS.shipperId`، `driverId` | الحمولة والرحلة | "طلباتي" و"الطلبات الواردة" باستعلام واحد، والتحقق من الصلاحية بدون قراءة تانية |
| `REQUESTS.pickupOrder`، `dropoffOrder` | المحطات | حساب السعة من الطلبات لحالها، بدون ما نجيب الرحلة |
| `REQUESTS.pricePerKg`، `totalPrice` | الرحلة | **السعر بيتجمّد** لحظة الطلب، فتغيير السواق لسعره ما بيغيّر طلبات قائمة |
| `REQUESTS.productType`، `weightKg` | الحمولة | الطلب بيحكي قصته لحاله |
| `USERS.ratingAvg`، `ratingCount` | التقييمات | ما منحسب المعدّل بكل عرض. بينحسب من جديد من كل التقييمات بعد كل تقييم، فما بينحرف |

**4. MongoDB ما فيها foreign keys.**
السيرفر هو اللي بيضمن العلاقات: الـ service بيتأكد إنه الحمولة والرحلة موجودين وإلك قبل ما يربطهم، وكل ربط حساس (طلب، قبول، تسليم) جوّا transaction. هي نقطة منيحة للنقاش: "القيود اللي بتعملها SQL بالداتابيز، نحنا عاملينها بالـ transactions والتحديثات المشروطة".

## الفهارس والقيود

| المجموعة | الفهرس | الهدف |
| --- | --- | --- |
| `users` | `email` فريد | ما في حسابين بنفس الإيميل (`EMAIL_TAKEN`) |
| `auth_sessions` | `expiresAt` (TTL) | MongoDB بيحذف الجلسات المنتهية لحاله |
| `cities` | `nameEn` فريد، `corridorOrder` | المزامنة مع الممر بكل تشغيل، والترتيب |
| `trucks` | `driverId` | "شاحناتي" |
| `trips` | `driverId`، `(status, departureTime)`، `stops.cityId` | "رحلاتي"، والمطابقة: رحلات `scheduled` بتمر بمدينة معينة |
| `loads` | `ownerId` | "حمولاتي" |
| `requests` | `loadId`، `tripId`، `shipperId`، `driverId`، `(tripId, status)` | "طلباتي"، "الطلبات الواردة"، وحساب السعة (الطلبات المقبولة على رحلة) |
| `ratings` | `(requestId, fromUserId)` فريد، `toUserId` | تقييم واحد لكل شخص بكل طلب (`ALREADY_RATED`)، وحساب معدّل الشخص |

## حقول مخفية

`select: false` يعني الحقل ما بيطلع بأي استعلام إلا إذا طلبناه صراحة بالكود:

- `users.passwordHash`
- `auth_sessions.refreshTokenHash`
- `requests.deliveryCode`، `deliveryAttempts`، `deliveryAttemptsWindowStart`

وفوق هيك، `toJsonPlugin` بيحوّل `_id` لـ `id` وبيشيل `__v` و`passwordHash` من كل رد.
