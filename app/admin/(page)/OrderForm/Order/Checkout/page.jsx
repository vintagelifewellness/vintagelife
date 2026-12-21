"use client";
import React, { useState, useEffect } from "react";
import axios from "axios";
import Link from "next/link";
import { useSession } from "next-auth/react";
import Checkout from "@/components/Checkout/Checkout";
import { InputField, SelectField } from "@/components/forminput/Input";
import toast, { Toaster } from "react-hot-toast";
import { useRouter } from "next/navigation";
import { signOut } from 'next-auth/react';

export default function Page() {
    const router = useRouter();
    const [cart, setCart] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");
    const [cnfList, setCnfList] = useState([]);
    const [formError, setFormError] = useState("");
    const [sameAsBilling, setSameAsBilling] = useState(false);
    const { data: session } = useSession();
    const [dsid, setDsid] = useState("");
    const [userdata, setUserdata] = useState(null);
    const [submitting, setSubmitting] = useState(false);
    const [formData, setFormData] = useState({
        date: new Date().toISOString().split("T")[0],
        transactionId: "",
        dscode: "",
        dsname: "",
        address: "",
        mobileno: "",
        shippingAddress: "",
        shippingmobile: "",
        shippinpPincode: "",
        paymentmod: "",
        salegroup: "",
        productDetails: [{ productgroup: "", product: "", quantity: "" }],
        shippingcharge: "",
        netamount: "",
        remarks: "",
        totalsp: "",
        outofraj: "", ordertype: "Order",
        orderat: "Main Branch",
        cfName: "", // C&F member ka naam
        cfId: ""    // C&F member ki ID


    });
    useEffect(() => {
        const fetchCnf = async () => {
            try {
                const res = await axios.get("/api/c&f/fetchallactive/user");
                setCnfList(res.data.data || []); // API se data store kar liya
            } catch (err) {
                console.error("C&F fetch error", err);
            }
        };
        fetchCnf();
    }, []);
    useEffect(() => {
        const fetchUserData = async () => {
            if (!session?.user?.email) return;
            try {
                const response = await axios.get(`/api/user/find-admin-byemail/${session.user.email}`);
                if (response.data?.dscode) {
                    setDsid(response.data?.dscode);
                    setUserdata(response.data);
                    if (response.data.defaultdata !== "user") {
                        console.log("Logging out because userstatus is:", response.data.defaultdata);
                        await signOut({ callbackUrl: "/" });
                    } else {
                        console.log("User is logged in with defaultdata: user");
                    }
                }
            } catch (error) {
                console.error("Failed to fetch user data:", error);
                setError("Unable to fetch user details.");
            }
        };
        fetchUserData();
    }, [session?.user?.email]);

    useEffect(() => {
        if (userdata) {
            setFormData(prev => ({
                ...prev,
                mobileno: userdata?.mobileNo || "",
                dsname: userdata?.name || "",
                address: [
                    userdata?.address?.addressLine1,
                    userdata?.address?.addressLine2,
                    userdata?.address?.landmark,
                    userdata?.address?.city,
                    userdata?.address?.state,
                    userdata?.address?.pinCode,
                ]
                    .filter(Boolean)
                    .join(", "),
                remarks: userdata?.address.state || ""

            }));
        }
    }, [userdata]);

    useEffect(() => {
        const fetchCart = async () => {
            if (!dsid) return;
            setLoading(true);
            setError("");
            try {
                const response = await axios.get(`/api/cart/userall/${dsid}`);
                const cartData = response.data.data || [];
                setCart(cartData);

                const allProductDetails = cartData.flatMap(entry => entry.productDetails || []);
                const totalNetAmount = cartData.reduce((sum, entry) => sum + parseFloat(entry.netamount || "0"), 0);
                const totalSp = cartData.reduce((sum, entry) => sum + parseFloat(entry.totalsp || "0"), 0);
                const shippingCharge = totalNetAmount > 1000 ? 0 : 0;

                setFormData(prev => ({
                    ...prev,
                    dscode: dsid,
                    productDetails: allProductDetails,
                    netamount: totalNetAmount + shippingCharge,
                    totalsp: totalSp,
                    shippingcharge: shippingCharge,
                }));
            } catch (error) {
                setError(error.response?.data?.message || "Failed to fetch products.");
            } finally {
                setLoading(false);
            }
        };

        fetchCart();
    }, [dsid]);

    const handleChange = (e) => {
        const { name, value } = e.target;

        if (name === "orderat") {
            setFormData(prev => ({
                ...prev,
                orderat: value,
                cfName: value === "Main Branch" ? "" : prev.cfName,
                cfId: value === "Main Branch" ? "" : prev.cfId
            }));
        }
        else if (name === "cfName") {
            const selectedMember = cnfList.find(
                c => (c.cfName || c.name) === value
            );
            setFormData(prev => ({
                ...prev,
                cfName: value,
                cfId: selectedMember ? selectedMember._id : "" // Agar API me id ka naam kuch aur hai toh _id ki jagah wo likhna
            }));
        }
        else {
            setFormData(prev => ({
                ...prev,
                [name]: value,
            }));
        }
    };

    const handleCheckboxChange = () => {
        setSameAsBilling(prev => {
            const newVal = !prev;
            if (newVal) {
                setFormData(prev => ({
                    ...prev,
                    shippingAddress: prev.address,
                    shippingmobile: prev.mobileno,
                    shippingPincode: userdata?.address?.pinCode || ""
                }));
            } else {
                // Clear shipping fields
                setFormData(prev => ({
                    ...prev,
                    shippingAddress: '',
                    shippingmobile: '',
                    shippingPincode: ''
                }));
            }
            return newVal;
        });
    };




    const handleSubmit = async () => {
        setFormError("");

        const requiredFields = [
            "date", "dscode", "dsname", "address", "mobileno",
            "shippingAddress", "shippingmobile", "shippinpPincode",
            "paymentmod", "salegroup", "netamount", "totalsp",
            "outofraj", "remarks",
        ];

        if (
            Number(userdata?.activesp) === 50 &&
            Number(formData?.netamount) >= 10000
        ) {
            requiredFields.push("ordertype");
        }

        // Required field validation
        for (const field of requiredFields) {
            if (
                formData[field] === undefined ||
                formData[field] === null ||
                String(formData[field]).trim() === ""
            ) {
                const message = `Please fill required field: ${field}`;

                setFormError(message);
                toast.error(message);
                return;
            }
        }

        // C&F validation
        if (formData.orderat === "C&F") {
            if (!formData.cfName || !formData.cfId) {
                const message = "Please select C&F Member";

                setFormError(message);
                toast.error(message);
                return;
            }
        }

        // Account validation
        if (userdata?.defaultdata?.toLowerCase() !== "user") {
            const message = "Your account is not active. Please login again.";

            setFormError(message);
            toast.error(message);

            setTimeout(async () => {
                await signOut({ callbackUrl: "/" });
            }, 1500);

            return;
        }

        // Online payment validation
        if (formData.paymentmod === "Online" && !formData.transactionId) {
            const message = "Transaction ID is required for Online payments.";

            setFormError(message);
            toast.error(message);
            return;
        }

        setSubmitting(true);

        try {

            // Register Order
            const response = await axios.post(
                "/api/order/create",
                formData
            );

            if (!response.data?.success) {
                throw new Error(
                    response.data?.message || "Order registration failed"
                );
            }

            toast.success(response.data.message || "Order registered successfully");

            // Delete cart after successful order
            try {
                const deleteResponse = await axios.delete(
                    `/api/cart/deleteByDscode?dscode=${encodeURIComponent(formData.dscode)}`
                );

                if (!deleteResponse.data.success) {
                    console.warn("Cart deletion failed:", deleteResponse.data.message);
                }

            } catch (deleteError) {
                console.error("Cart deletion error:", deleteError);
                toast.error("Order placed, but cart could not be cleared.");
            }

            router.push("./CreateOrder");

        } catch (err) {

            console.error("Order Registration Error:", err);

            // Show exact backend error
            const errorMessage =
                err.response?.data?.message ||
                err.message ||
                "Something went wrong while submitting the order.";

            setFormError(errorMessage);
            toast.error(errorMessage);

        } finally {
            setSubmitting(false);
        }
    };



    return (
        <div className=" space-y-4">
            <div className="grid lg:grid-cols-5 gap-4">
                <Checkout data={userdata} /> <Toaster />
                <div className="lg:col-span-3">
                    <table className="w-full text-sm text-left text-gray-700 border border-gray-300 rounded-lg shadow-md mt-6">
                        <thead>
                            <tr className="bg-gray-200">
                                <th colSpan={2} className="px-4 py-4 text-center text-2xl font-bold text-gray-800">
                                    Shipping Address
                                </th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200">
                            <tr>
                                <td colSpan={2} className="px-4 py-2">
                                    <label className="inline-flex items-center space-x-2">
                                        <input
                                            type="checkbox"
                                            checked={sameAsBilling}
                                            onChange={handleCheckboxChange}
                                            className="form-checkbox"
                                        />
                                        <span>Same as billing address</span>
                                    </label>
                                </td>
                            </tr>
                            <InputField label="Date" name="date" type="date" defaultValue={formData.date} disabled />
                            <SelectField
                                label="Medium of Payment"
                                name="paymentmod"
                                options={["Cash", "Online"]}
                                value={formData.paymentmod}
                                onChange={handleChange}
                            />
                            {formData.paymentmod === "Online" && (
                                <InputField label="Transaction ID" name="transactionId" placeholder="Enter Transaction ID" onChange={handleChange} required />
                            )}
                            <InputField label="DS Code" name="dscode" defaultValue={formData.dscode} disabled required />
                            <InputField label="DS Name" name="dsname" defaultValue={formData.dsname} disabled required />
                            <InputField label="Address" name="address" defaultValue={formData.address} disabled required />
                            <InputField label="Mobile" name="mobileno" defaultValue={formData.mobileno} disabled required />
                            <InputField label="Shipping Address" name="shippingAddress" defaultValue={formData.shippingAddress} onChange={handleChange} required />
                            <InputField label="Shipping Mobile" name="shippingmobile" type="tel" defaultValue={formData.shippingmobile} onChange={handleChange} required />
                            <InputField label="Shipping Pincode" name="shippinpPincode" defaultValue={formData.shippinpPincode} onChange={handleChange} required />
                            <InputField label="Net Amount" name="netamount" defaultValue={formData.netamount} disabled />
                            <InputField label="Total RP" name="totalsp" defaultValue={formData.totalsp} disabled />
                            <InputField label="Shipping Charge" name="shippingcharge" defaultValue={formData.shippingcharge} disabled />
                            <SelectField label="Sale Group" name="salegroup" options={["SAO", "SGO"]} value={formData.salegroup} onChange={handleChange} required />
                            <SelectField label="Out Of Rajasthan" name="outofraj" options={["YES", "NO"]} value={formData.outofraj} onChange={handleChange} required />

                            <InputField label="Shipping State" name="remarks" defaultValue={formData.remarks} onChange={handleChange} disabled required />

                            <SelectField
                                label="Order At"
                                name="orderat"
                                options={["Main Branch", "C&F"]}
                                value={formData.orderat}
                                onChange={handleChange}
                                required
                            />

                            {formData.orderat === "C&F" && (
                                <SelectField
                                    label="Select C&F Member"
                                    name="cfName"
                                    options={cnfList.map(c => c.cfName || c.name)}
                                    value={formData.cfName}
                                    onChange={handleChange}
                                />
                            )}
                            {
                                Number(userdata?.activesp) === 50 &&
                                Number(formData?.totalsp) >= 100 && (
                                    <SelectField
                                        label="Order Type"
                                        name="ordertype"
                                        options={["Order", "Upgrade"]}
                                        value={formData.ordertype}
                                        onChange={handleChange}
                                        required
                                    />
                                )
                            }

                        </tbody>
                    </table>

                    {formError && <p className="text-red-700 mt-2">{formError}</p>}

                    <button
                        onClick={handleSubmit}
                        disabled={submitting}
                        className={`mt-4 px-6 py-2 rounded transition-all ${submitting ? 'bg-gray-400 cursor-not-allowed' : 'bgn hover:bg-blue-700 text-white'
                            }`}
                    >
                        {submitting ? "Submitting..." : "Submit Order"}
                    </button>

                </div>
            </div>
        </div>
    );
}
