import dbConnect from "@/lib/dbConnect";
import TravelfundModel from "@/model/travelfund";
import UserModel from "@/model/User";
import ClosingHistoryModel from "@/model/ClosingHistory";

// 🔴 Minimum date lock — isse pehle ka data kabhi process nahi hoga
const MIN_DATE_IST = "2026-12-04"; // YYYY-MM-DD (IST)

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
    // ─────────────────────────────────────────────────────────────
    const existingTravelfundEntries = await TravelfundModel.find(
      {
        defaultdata: "travelfund",
        date: { $gte: MIN_DATE_IST }, // 🔴 minimum date filter
      },
      { dsid: 1, payamount: 1, date: 1, _id: 0 }
    ).lean();

    // Map: date -> Set of "dsid|payamount"
    const existingByDate = new Map();
    for (const e of existingTravelfundEntries) {
      if (!existingByDate.has(e.date)) {
        existingByDate.set(e.date, new Set());
      }
      existingByDate.get(e.date).add(`${e.dsid}|${e.payamount}`);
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

      // user8 se match — activesp === "100"
      const dsids = closingEntries.map((e) => e.dsid);

      const potentialUsers = await UserModel.find(
        { dscode: { $in: dsids } },
        "dscode name acnumber ifscCode bankName activesp"
      ).lean();

      const activeDsidSet = new Set(
        potentialUsers
          .filter((u) => u.activesp === "100")
          .map((u) => u.dscode)
      );

      const filteredEntries = closingEntries.filter((e) =>
        activeDsidSet.has(e.dsid)
      );

      const existingKeySet = existingByDate.get(dateStr) || new Set();

      let insertedForDate = 0;
      let skippedForDate = 0;

      for (const e of filteredEntries) {
        const closingPay = Number(e.payamount) || 0;

        const charges = +(closingPay * 0.02).toFixed(2);
        const payamount = +(closingPay * 0.13).toFixed(2);
        const amount = String(closingPay);

        const key = `${e.dsid}|${String(payamount)}`;

        if (existingKeySet.has(key)) {
          skippedForDate++;
          continue;
        }

        allDocsToInsert.push({
          dsid: e.dsid,
          name: e.name || "N/A",
          acnumber: e.acnumber || "N/A",
          ifscCode: e.ifscCode || "N/A",
          bankName: e.bankName || "N/A",

          amount,
          charges: String(charges),
          payamount: String(payamount),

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
        total: filteredEntries.length,
      });
    }

    // ─────────────────────────────────────────────────────────────
    // STEP 4: Bulk insert
    // ─────────────────────────────────────────────────────────────
    if (allDocsToInsert.length > 0) {
      await TravelfundModel.insertMany(allDocsToInsert, { ordered: false });
    }

    const totalInserted = results.reduce((s, r) => s + r.inserted, 0);
    const totalSkipped = results.reduce((s, r) => s + r.skipped, 0);

    return new Response(
      JSON.stringify({
        message: `Travel fund process completed.`,
        minDate: MIN_DATE_IST,
        totalInserted,
        totalSkipped,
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