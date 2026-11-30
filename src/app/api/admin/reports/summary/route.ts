import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth-server";
import { adminDb } from "@/lib/firebase-admin";

export async function GET(request: Request) {
  const auth = await requirePermission(request, "analytics.view");
  if (!auth.ok) return NextResponse.json({ success: false, message: auth.message }, { status: 401 });

  // Only single-field filters here: a filtered sum() needs a composite Firestore index,
  // which production does not have, so paid revenue is added up from a projection instead.
  // Archived orders stay in the database but are left out of the dashboard totals.
  const [orders, archivedOrders, products, archivedProducts, users, paidSnapshot] = await Promise.all([
    adminDb.collection("orders").count().get(),
    adminDb.collection("orders").where("archived", "==", true).count().get(),
    adminDb.collection("products").count().get(),
    adminDb.collection("products").where("archived", "==", true).count().get(),
    adminDb.collection("users").count().get(),
    adminDb.collection("orders").where("paymentStatus", "==", "Paid").select("total", "archived").get(),
  ]);
  let paidOrders = 0;
  let revenue = 0;
  let archivedRevenue = 0;
  for (const document of paidSnapshot.docs) {
    const data = document.data();
    if (data.archived === true) { archivedRevenue += Number(data.total) || 0; continue; }
    paidOrders += 1;
    revenue += Number(data.total) || 0;
  }

  return NextResponse.json({ success: true, summary: {
    orders: orders.data().count - archivedOrders.data().count,
    products: products.data().count - archivedProducts.data().count,
    users: users.data().count,
    paidOrders,
    revenue,
    // Shown under the dashboard cards so admins can see what archiving took out.
    archivedOrders: archivedOrders.data().count,
    archivedRevenue,
    generatedAt: new Date().toISOString(),
  } });
}
