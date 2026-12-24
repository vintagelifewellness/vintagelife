import dbConnect from "@/lib/dbConnect";
import OrderModel from "@/model/Order";
import CnfStockModel from "@/model/cnfstock";
import CnfModel from "@/model/c&fusers";

export async function POST(req) {
    await dbConnect();

    try {
        const data = await req.json();

        // ==================================
        // CHECK CNF STOCK IF cfId EXISTS
        // ==================================

        if (data.cfId) {

            // 1. Find CNF using MongoDB _id
            const cnfData = await CnfModel.findById(data.cfId)
                .select("dscode")
                .lean();

            if (!cnfData) {
                return Response.json({
                    message: "CNF not found",
                    success: false
                }, { status: 400 });
            }

            // 2. Get dscode from CNF
            const dscode = cnfData.dscode;

            // 3. Find stock using dscode
            const stockData = await CnfStockModel.findOne({
                dscode: dscode
            }).lean();

            if (!stockData) {
                return Response.json({
                    message: `Stock not found for ${dscode}`,
                    success: false
                }, { status: 400 });
            }

            if (!data.productDetails?.length) {
                return Response.json({
                    message: "Product details are required",
                    success: false
                }, { status: 400 });
            }

            // 4. CHECK ALL PRODUCTS FIRST (कुछ भी डिडक्ट नहीं)
            for (const item of data.productDetails) {

                const stockProduct = stockData.productDetails.find(
                    stock =>
                        stock.product?.trim().toLowerCase() ===
                        item.product?.trim().toLowerCase()
                );

                if (!stockProduct) {
                    return Response.json({
                        message: `${item.product} is not available in CNF stock`,
                        success: false
                    }, { status: 400 });
                }

                const availableQty = Number(stockProduct.quantity);
                const requiredQty = Number(item.quantity);

                if (
                    !Number.isFinite(availableQty) ||
                    !Number.isFinite(requiredQty) ||
                    requiredQty <= 0 ||
                    availableQty < requiredQty
                ) {
                    return Response.json({
                        message: `Insufficient stock for ${item.product}. Available: ${stockProduct.quantity}, Required: ${item.quantity}`,
                        success: false
                    }, { status: 400 });
                }
            }

            // ==================================
            // ALL CHECKS PASSED → NOW DEDUCT
            // ==================================

            const deductedItems = []; // rollback के लिए ट्रैक करें

            try {
                for (const item of data.productDetails) {

                    const requiredQty = Number(item.quantity);

                    const result = await CnfStockModel.updateOne(
                        {
                            dscode: dscode,
                            "productDetails.product": {
                                $regex: `^${item.product.trim()}$`,
                                $options: "i"
                            }
                        },
                        {
                            $inc: { "productDetails.$.quantity": -requiredQty }
                        }
                    );

                    if (result.modifiedCount === 0) {
                        throw new Error(
                            `Failed to deduct stock for ${item.product}`
                        );
                    }

                    deductedItems.push({
                        product: item.product,
                        quantity: requiredQty
                    });
                }
            } catch (deductError) {
                // ==================================
                // MANUAL ROLLBACK: जो डिडक्ट हुआ वापस जोड़ो
                // ==================================
                for (const item of deductedItems) {
                    await CnfStockModel.updateOne(
                        {
                            dscode: dscode,
                            "productDetails.product": {
                                $regex: `^${item.product.trim()}$`,
                                $options: "i"
                            }
                        },
                        {
                            $inc: { "productDetails.$.quantity": item.quantity }
                        }
                    );
                }

                return Response.json({
                    message: deductError.message || "Stock deduction failed, rolled back",
                    success: false
                }, { status: 400 });
            }
        }

        // ==================================
        // REGISTER ORDER
        // ==================================

        const newdata = new OrderModel(data);
        await newdata.save();

        return Response.json({
            message: "Order Register Successfully",
            success: true
        }, { status: 200 });

    } catch (error) {

        console.log("Order Registration Error:", error);

        return Response.json({
            message: error.message || "Error in Order Registration",
            success: false
        }, { status: 500 });
    }
}