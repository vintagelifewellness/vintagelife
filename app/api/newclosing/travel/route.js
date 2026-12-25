import dbConnect from "@/lib/dbConnect";
import TravelfundModel from "@/model/travelfund";
import UserModel from "@/model/User";
import ClosingHistoryModel from "@/model/ClosingHistory";

// 🔴 Minimum date lock — isse pehle ka data kabhi process nahi hoga
const MIN_DATE_IST = "2026-12-04"; // YYYY-MM-DD (IST)

// 🔴 SAO / SGO eligibility range (exclusive)
const SAO_MIN = 1200;
const SAO_MAX = 192000;
const SGO_MIN = 600;
const SGO_MAX = 96000;

/**
 * Check if a user is eligible for travel fund based on saosp / sgosp ranges.
 * saosp and sgosp are stored as Strings in UserModel, so we parse safely.
 * Conditions (both must be true, exclusive bounds):
 *   1200   < saosp < 192000
 *   600    < sgosp < 96000
 */
function isEligibleForTravelFund(user) {
  const saosp = Number(user?.saosp);
  const sgosp = Number(user?.sgosp);

  if (!Number.isFinite(saosp) || !Number.isFinite(sgosp)) {
    return false;
  }

  return (
    saosp > SAO_MIN &&
    saosp < SAO_MAX &&
    sgosp > SGO_MIN &&
    sgosp < SGO_MAX
  );
}

/**
 * Normalize any money value to a 2-decimal string.
 * Ensures "130.5" and "130.50" produce the same key.
 */
const toMoneyStr = (n) => (Number(n) || 0).toFixed(2);

export async function POST(req) {
  await dbConnect();

  try {
    // ─────────────────────────────────────────────────────────────
    // STEP 1: ClosingHistory se distinct dates nikaalo (IST)
    //         MIN_DATE se pehle wali hata do
    // ─────────────────────────────────────────────────────────────
    const closingDates = await ClosingHistoryModel.aggregate([
      { $match: { defaultdata: "ClosingHistory" } },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m-%d",
              date: "$createdAt",
              timezone: "Asia/Kolkata",
            },
          },
        },
      },
      {
        $match: {
          _id: { $gte: MIN_DATE_IST }, // 🔴 minimum date filter
        },
      },
      { $sort: { _id: 1 } },
    ]);

    if (closingDates.length === 0) {
      return new Response(
        JSON.stringify({
          message: `No closing history found on or after ${MIN_DATE_IST}.`,
        }),
        { status: 404 }
      );
    }

    const allClosingDateStrings = closingDates.map((d) => d._id);

    // ─────────────────────────────────────────────────────────────
    // STEP 2: Travelfund ki existing entries (MIN_DATE ke baad)
    //         Keys normalized to 2-decimal strings
    // ─────────────────────────────────────────────────────────────
    const existingTravelfundEntries = await TravelfundModel.find(
      {
        defaultdata: "travelfund",
        date: { $gte: MIN_DATE_IST }, // 🔴 minimum date filter
      },
      { dsid: 1, payamount: 1, date: 1, _id: 0 }
    ).lean();

    // Map: date -> Set of "dsid|payamount" (both sides normalized)
    const existingByDate = new Map();
    for (const e of existingTravelfundEntries) {
      if (!existingByDate.has(e.date)) {
        existingByDate.set(e.date, new Set());
      }
      existingByDate.get(e.date).add(`${e.dsid}|${toMoneyStr(e.payamount)}`);
    }

    // ─────────────────────────────────────────────────────────────
    // STEP 3: Har closing date ke liye process karo
    // ─────────────────────────────────────────────────────────────
    const results = [];
    const allDocsToInsert = [];

    for (const dateStr of allClosingDateStrings) {
      // Safety: minimum date se pehle skip (redundant but safe)
      if (dateStr < MIN_DATE_IST) continue;

      const [year, month, day] = dateStr.split("-").map(Number);
      if ([year, month, day].some(Number.isNaN)) continue;

      const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

      const startOfDayIST = new Date(
        Date.UTC(year, month - 1, day) - IST_OFFSET_MS
      );
      const endOfDayIST = new Date(startOfDayIST.getTime() + 86400000 - 1);

      // Us date ki closing entries
      const closingEntries = await ClosingHistoryModel.find({
        defaultdata: "ClosingHistory",
        createdAt: { $gte: startOfDayIST, $lte: endOfDayIST },
      }).lean();

      if (closingEntries.length === 0) continue;

      // Unique dsids (avoid duplicate $in matches)
      const dsids = [...new Set(closingEntries.map((e) => e.dsid))];

      const potentialUsers = await UserModel.find(
        { dscode: { $in: dsids } },
        "dscode name acnumber ifscCode bankName activesp saosp sgosp"
      ).lean();

      // Map for quick lookup when building docs
      const userMap = new Map(potentialUsers.map((u) => [u.dscode, u]));

      // 🔴 Eligibility: activesp === "100"  AND  saosp/sgosp in range
      const eligibleDsidSet = new Set(
        potentialUsers
          .filter((u) => u.activesp === "100" && isEligibleForTravelFund(u))
          .map((u) => u.dscode)
      );

      const filteredEntries = closingEntries.filter((e) =>
        eligibleDsidSet.has(e.dsid)
      );

      const existingKeySet = existingByDate.get(dateStr) || new Set();

      const ineligibleForDate =
        closingEntries.length - filteredEntries.length;

      let insertedForDate = 0;
      let skippedForDate = 0;

      for (const e of filteredEntries) {
        const closingPay = Number(e.payamount) || 0;

        const charges = +(closingPay * 0.02).toFixed(2);
        const payamountNum = +(closingPay * 0.13).toFixed(2);
        const payamountStr = toMoneyStr(payamountNum);
        const amount = String(closingPay);

        const key = `${e.dsid}|${payamountStr}`;

        if (existingKeySet.has(key)) {
          skippedForDate++;
          continue;
        }

        const user = userMap.get(e.dsid);

        allDocsToInsert.push({
          dsid: e.dsid,
          name: user?.name || e.name || "N/A",
          acnumber: user?.acnumber || e.acnumber || "N/A",
          ifscCode: user?.ifscCode || e.ifscCode || "N/A",
          bankName: user?.bankName || e.bankName || "N/A",

          amount,
          charges: String(charges),
          payamount: payamountStr,

          date: dateStr, // closing date
          status: false,
          updatestatus: false,
          invalidstatus: false,
          defaultdata: "travelfund",
        });

        existingKeySet.add(key);
        insertedForDate++;
      }

      existingByDate.set(dateStr, existingKeySet);

      results.push({
        date: dateStr,
        inserted: insertedForDate,
        skipped: skippedForDate,
        ineligible: ineligibleForDate, // 🔴 kitne users range se bahar the
        total: filteredEntries.length,
      });
    }

    // ─────────────────────────────────────────────────────────────
    // STEP 4: Bulk insert — with partial-failure handling
    // ─────────────────────────────────────────────────────────────
    let insertedCount = 0;
    let failedCount = 0;

    if (allDocsToInsert.length > 0) {
      try {
        const res = await TravelfundModel.insertMany(allDocsToInsert, {
          ordered: false,
        });
        insertedCount = res.length;
      } catch (bulkErr) {
        // ordered:false → some docs may have inserted before the error
        insertedCount = bulkErr?.insertedDocs?.length ?? 0;
        failedCount = allDocsToInsert.length - insertedCount;
        console.error("Bulk insert partial failure:", bulkErr.message);
      }
    }

    const totalSkipped = results.reduce((s, r) => s + r.skipped, 0);
    const totalIneligible = results.reduce((s, r) => s + r.ineligible, 0);

    console.log(
      `[travel-fund] inserted=${insertedCount} failed=${failedCount} skipped=${totalSkipped} ineligible=${totalIneligible}`
    );

    return new Response(
      JSON.stringify({
        message: `Travel fund process completed.`,
        minDate: MIN_DATE_IST,
        eligibilityRange: {
          saosp: { min: SAO_MIN, max: SAO_MAX },
          sgosp: { min: SGO_MIN, max: SGO_MAX },
        },
        totalInserted: insertedCount,
        totalFailed: failedCount,
        totalSkipped,
        totalIneligible,
        datesProcessed: results,
      }),
      { status: 200 }
    );
  } catch (error) {
    console.error("Error generating travel fund:", error);
    return new Response(
      JSON.stringify({
        message: "Something went wrong during the travel fund process.",
        error: error.message,
      }),
      { status: 500 }
    );
  }
}