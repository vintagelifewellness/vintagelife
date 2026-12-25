import dbConnect from "@/lib/dbConnect";
import LevelsModel from "@/model/Level";

export const GET = async (request) => {
  try {
    await dbConnect();

    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim();
    const level_name = searchParams.get("level_name")?.trim();

    const filter = { defaultdata: "Level" };

    if (level_name) {
      filter.level_name = level_name;
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(escaped, "i");
      filter.$or = [
        { level_name: regex },
        { description: regex },
      ];
    }

    const data = await LevelsModel.find(filter)
      .sort({ sao: 1, _id: 1 })
      .lean();

    return Response.json(
      {
        message: "Data fetched successfully!",
        success: true,
        data,
        total: data.length,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error fetching levels:", error);
    return Response.json(
      {
        message: "Error fetching levels",
        success: false,
      },
      { status: 500 }
    );
  }
};