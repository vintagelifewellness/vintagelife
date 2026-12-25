import dbConnect from "@/lib/dbConnect";
import TravelfundModel from "@/model/travelfund";

export const GET = async (request) => {
  try {
    await dbConnect();

    const { searchParams } = new URL(request.url);

    // ── Pagination ──────────────────────────────────────────────
    const requestedPage = Math.max(
      1,
      parseInt(searchParams.get("page"), 10) || 1
    );

    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit"), 10) || 20)
    );

    // ── Filters ─────────────────────────────────────────────────
    const dscode = searchParams.get("dscode")?.trim();
    const date = searchParams.get("date")?.trim();
    const search = searchParams.get("search")?.trim();

    const filter = {
      invalidstatus: false,
      status: false,
    };

    if (dscode) {
      filter.dsid = dscode;
    }

    // Free-text search across name / dsid / acnumber / ifsc / bank
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [
        { name: regex },
        { dsid: regex },
        { acnumber: regex },
        { ifscCode: regex },
        { bankName: regex },
      ];
    }

    if (date) {
      const dateStart = new Date(`${date}T00:00:00.000Z`);

      if (isNaN(dateStart.getTime())) {
        return Response.json(
          { success: false, message: "Invalid date format" },
          { status: 400 }
        );
      }

      const dateEnd = new Date(dateStart);
      dateEnd.setUTCDate(dateEnd.getUTCDate() + 1);

      filter.createdAt = { $gte: dateStart, $lt: dateEnd };
    }

    // ── Count first (must exist before clamping page) ───────────
    const total = await TravelfundModel.countDocuments(filter);

    // ── Clamp page ──────────────────────────────────────────────
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * limit;

    // ── Fetch paginated data ────────────────────────────────────
    const data = await TravelfundModel.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return Response.json(
      {
        message: "Data fetched successfully!",
        success: true,
        data,
        total,
        currentPage,
        totalPages,
        limit,
        hasNextPage: currentPage < totalPages,
        hasPrevPage: currentPage > 1,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error fetching travel fund data:", error);
    return Response.json(
      { success: false, message: "Failed to fetch data" },
      { status: 500 }
    );
  }
};