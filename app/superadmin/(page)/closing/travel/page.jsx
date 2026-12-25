'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import * as XLSX from 'xlsx';

/* ──────────────────────────────────────────────────────────────
   Custom hook: debounced value
   ────────────────────────────────────────────────────────────── */
function useDebounce(value, delay = 400) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export default function Page() {
  // ── UI state ────────────────────────────────────────────────
  const [showModal, setShowModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [error, setError] = useState(null);

  // ── Data state ──────────────────────────────────────────────
  const [data, setData] = useState([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  // ── Filter state ────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [dscode, setDscode] = useState('');
  const [date, setDate] = useState('');

  const debouncedSearch = useDebounce(search, 400);
  const debouncedDscode = useDebounce(dscode, 400);

  // ── Abort controller ref (prevents race conditions) ─────────
  const abortRef = useRef(null);

  /* ────────────────────────────────────────────────────────────
     Fetch data — single source of truth
     ──────────────────────────────────────────────────────────── */
  const fetchData = useCallback(
    async (page = 1) => {
      // Cancel any in-flight request
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError(null);

      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: '10',
        });

        if (debouncedSearch) params.set('search', debouncedSearch);
        if (debouncedDscode) params.set('dscode', debouncedDscode);
        if (date) params.set('date', date);

        const res = await fetch(
          `/api/closing/gettravelfund?${params.toString()}`,
          { signal: controller.signal }
        );

        const result = await res.json();

        if (!res.ok || !result.success) {
          throw new Error(result.message || 'Failed to fetch data');
        }

        setData(result.data || []);
        setTotalPages(result.totalPages || 1);
        setTotalRecords(result.total || 0);
        setCurrentPage(result.currentPage || 1);
      } catch (err) {
        if (err.name === 'AbortError') return; // ignore aborted requests
        console.error('Failed to fetch data:', err);
        setError(err.message || 'Failed to fetch data');
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, debouncedDscode, date]
  );

  /* ────────────────────────────────────────────────────────────
     Trigger fetch when page or filters change
     ──────────────────────────────────────────────────────────── */
  useEffect(() => {
    fetchData(currentPage);
  }, [currentPage, fetchData]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearch, debouncedDscode, date]);

  /* ────────────────────────────────────────────────────────────
     Row-level input handlers (immutable updates)
     ──────────────────────────────────────────────────────────── */
  const updateRowField = (id, field, value) => {
    setData((prev) =>
      prev.map((row) => (row._id === id ? { ...row, [field]: value } : row))
    );
  };

  /* ────────────────────────────────────────────────────────────
     Actions
     ──────────────────────────────────────────────────────────── */
  const handleConfirm = async () => {
    setConfirmLoading(true);
    try {
      const res = await fetch('/api/newclosing/travel', { method: 'POST' });
      const result = await res.json();
      alert(result.message || 'Done');
      await fetchData(currentPage);
    } catch {
      alert('API call failed!');
    } finally {
      setConfirmLoading(false);
      setShowModal(false);
    }
  };

  const handleSuccess = async (id, utr) => {
    if (!utr || !utr.trim()) {
      return alert('UTR is required for success');
    }

    try {
      const res = await fetch('/api/closing/updatetravel', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          updateData: {
            utr: utr.trim(),
            status: true,
            statusapprovedate: new Date(),
          },
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.message || 'Update failed');
      }
      alert(result.message || 'Marked as Success');
      await fetchData(currentPage);
    } catch (err) {
      console.error('Success update failed:', err);
      alert(err.message || 'Failed to mark as success.');
    }
  };

  const handleInvalid = async (id, reason) => {
    if (!reason || !reason.trim()) {
      return alert('Invalid reason is required');
    }

    try {
      const res = await fetch('/api/closing/updatetravel', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          updateData: {
            invalidresn: reason.trim(),
            invalidstatus: true,
          },
        }),
      });

      const result = await res.json();
      if (!res.ok || !result.success) {
        throw new Error(result.message || 'Update failed');
      }
      alert(result.message || 'Marked as Invalid');
      await fetchData(currentPage);
    } catch (err) {
      console.error('Invalid update failed:', err);
      alert(err.message || 'Failed to mark as invalid.');
    }
  };

  const handleExport = () => {
    const unpaid = data.filter((item) => !item.status);
    if (unpaid.length === 0) return alert('No unpaid records to export.');

    const formatted = unpaid.map((item) => ({
      DSID: item.dsid,
      Name: item.name,
      'A/C No': item.acnumber,
      IFSC: item.ifscCode,
      Bank: item.bankName,
      Amount: item.amount,
      'Pay Amount': item.payamount,
      Date: item.date,
    }));

    const worksheet = XLSX.utils.json_to_sheet(formatted);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Unpaid Closings');
    XLSX.writeFile(workbook, 'unpaid_closings.xlsx');
  };

  const clearFilters = () => {
    setSearch('');
    setDscode('');
    setDate('');
  };

  /* ────────────────────────────────────────────────────────────
     Render
     ──────────────────────────────────────────────────────────── */
  return (
    <div className="p-4 space-y-6">
      {/* ── Toolbar ──────────────────────────────────────────── */}
      <div className="flex flex-wrap justify-between gap-4">
        <button
          onClick={() => setShowModal(true)}
          className="px-6 py-2 bg-blue-500 text-white rounded hover:bg-blue-600"
        >
          Travel Fund Closing
        </button>

        <button
          onClick={handleExport}
          className="px-6 py-2 bg-yellow-500 text-white rounded hover:bg-yellow-600"
        >
          Export to Excel
        </button>
      </div>

      {/* ── Filters ──────────────────────────────────────────── */}
      <div className="flex flex-wrap gap-3 items-end bg-gray-50 p-4 rounded-xl border border-gray-200">
        <div className="flex flex-col">
          <label className="text-xs text-gray-600 mb-1">Search</label>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, DSID, A/C No..."
            className="border rounded px-3 py-2 text-sm w-56"
          />
        </div>

        <div className="flex flex-col">
          <label className="text-xs text-gray-600 mb-1">DS Code</label>
          <input
            type="text"
            value={dscode}
            onChange={(e) => setDscode(e.target.value)}
            placeholder="e.g. DS001"
            className="border rounded px-3 py-2 text-sm w-40"
          />
        </div>

        <div className="flex flex-col">
          <label className="text-xs text-gray-600 mb-1">Date</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="border rounded px-3 py-2 text-sm"
          />
        </div>

        <button
          onClick={clearFilters}
          className="px-4 py-2 bg-gray-200 rounded hover:bg-gray-300 text-sm"
        >
          Clear
        </button>
      </div>

      {/* ── Error banner ─────────────────────────────────────── */}
      {error && (
        <div className="bg-red-50 border border-red-300 text-red-700 px-4 py-3 rounded">
          {error}
          <button
            onClick={() => fetchData(currentPage)}
            className="ml-3 underline text-sm"
          >
            Retry
          </button>
        </div>
      )}

      {/* ── Table ────────────────────────────────────────────── */}
      <div className="overflow-auto rounded-xl border border-gray-300 shadow-md">
        {loading ? (
          <div className="text-center py-10">Loading data...</div>
        ) : data.length === 0 ? (
          <div className="text-center py-10 text-gray-500">No data found</div>
        ) : (
          <table className="min-w-full text-sm text-left">
            <thead className="bg-gray-100 text-gray-700">
              <tr>
                <th className="p-3 border">DSID</th>
                <th className="p-3 border">Name</th>
                <th className="p-3 border">A/C No</th>
                <th className="p-3 border">IFSC</th>
                <th className="p-3 border">Bank</th>
                <th className="p-3 border">Amount</th>
                <th className="p-3 border">TDS</th>
                <th className="p-3 border">Pay Amount</th>
                <th className="p-3 border">Date</th>
                <th className="p-3 border">Approve/Invalid</th>
              </tr>
            </thead>
            <tbody>
              {data.map((item) => (
                <tr key={item._id} className="hover:bg-gray-50">
                  <td className="p-3 border">{item.dsid}</td>
                  <td className="p-3 border">{item.name}</td>
                  <td className="p-3 border">{item.acnumber || '-'}</td>
                  <td className="p-3 border">{item.ifscCode || '-'}</td>
                  <td className="p-3 border">{item.bankName || '-'}</td>
                  <td className="p-3 border">{item.amount}</td>
                  <td className="p-3 border">{item.charges}</td>
                  <td className="p-3 border">{item.payamount}</td>
                  <td className="p-3 border">{item.date}</td>
                  <td className="p-3 border space-y-1">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="UTR"
                        value={item.successInput || ''}
                        onChange={(e) =>
                          updateRowField(item._id, 'successInput', e.target.value)
                        }
                        className="border rounded px-2 py-1 text-sm w-36"
                      />
                      <input
                        type="text"
                        placeholder="Invalid Reason"
                        value={item.invalidInput || ''}
                        onChange={(e) =>
                          updateRowField(item._id, 'invalidInput', e.target.value)
                        }
                        className="border rounded px-2 py-1 text-sm w-36"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() =>
                          handleSuccess(item._id, item.successInput)
                        }
                        className="bg-green-500 text-white px-2 py-1 rounded text-xs w-36 hover:bg-green-600"
                      >
                        Success
                      </button>
                      <button
                        onClick={() =>
                          handleInvalid(item._id, item.invalidInput)
                        }
                        className="bg-red-500 text-white px-2 py-1 rounded text-xs w-36 hover:bg-red-600"
                      >
                        Invalid
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Pagination ───────────────────────────────────────── */}
      <div className="flex flex-wrap justify-between items-center mt-4 gap-3">
        <div className="text-sm text-gray-600">
          Total Records: <b>{totalRecords}</b> | Page <b>{currentPage}</b> of{' '}
          <b>{totalPages}</b>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
            disabled={currentPage <= 1 || loading}
            className="px-4 py-2 bg-gray-200 rounded disabled:opacity-40"
          >
            Prev
          </button>

          <span className="px-3 py-2 text-sm font-semibold">
            {currentPage} / {totalPages}
          </span>

          <button
            onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
            disabled={currentPage >= totalPages || loading}
            className="px-4 py-2 bg-gray-200 rounded disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {/* ── Confirmation modal ───────────────────────────────── */}
      {showModal && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="bg-white p-8 rounded-xl shadow-2xl max-w-sm w-full text-center">
            <h2 className="text-2xl font-bold text-red-500 mb-4">
              Are you sure?
            </h2>
            <p className="text-gray-600 mb-6">
              This action cannot be undone. Do you want to continue?
            </p>
            <div className="flex justify-center gap-4">
              <button
                onClick={() => setShowModal(false)}
                className="px-5 py-2 bg-gray-200 rounded hover:bg-gray-300"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirm}
                disabled={confirmLoading}
                className="px-5 py-2 bg-orange-500 text-white rounded hover:bg-orange-600 disabled:opacity-60"
              >
                {confirmLoading ? 'Processing...' : 'Yes, Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}