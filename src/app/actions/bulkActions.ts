"use server";

import ExcelJS from 'exceljs';
import { adminDb } from '@/lib/firebase-admin';
import * as admin from 'firebase-admin';
import { ProductVariant } from '@/types';
import {
    canonicalCategory,
    brandKeyFrom,
    collapseBrandDisplays,
    normalizeDisplayField,
    resolveProductBrand,
} from '@/lib/catalog-normalize';
import { requirePermissionToken } from '@/lib/auth-server';

/**
 * Helper to get a value from a row using case-insensitive and trimmed keys
 */
function getRowValue(row: any, ...keys: string[]): any {
    const rowKeys = Object.keys(row);
    for (const targetKey of keys) {
        const normalizedTarget = targetKey.toLowerCase().trim();
        const foundKey = rowKeys.find(k => k.toLowerCase().trim() === normalizedTarget);
        if (foundKey && row[foundKey] !== undefined && row[foundKey] !== null) {
            return row[foundKey];
        }
    }
    return undefined;
}

function toPlainExportValue(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'object') return value;
    if (value instanceof Date) return value.toISOString();
    if ('toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function') {
        return (value as { toDate: () => Date }).toDate().toISOString();
    }
    if (Array.isArray(value)) return value.map(toPlainExportValue);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) return undefined;
    return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, toPlainExportValue(entry)])
    );
}

async function requireCatalogueActor(formData?: FormData, idToken?: string | null) {
    const token = idToken ?? (typeof formData?.get('idToken') === 'string' ? String(formData.get('idToken')) : null);
    return requirePermissionToken(token, 'catalogue.manage');
}

export async function uploadProductsFromExcel(formData: FormData) {
    const auth = await requireCatalogueActor(formData);
    if (!auth.ok) {
        return { success: false, error: auth.message || 'Catalogue permission required' };
    }

    const file = formData.get('file') as File;
    if (!file) {
        return { success: false, error: "No file provided" };
    }

    try {
        console.log("Bulk upload action started", { uid: auth.uid });
        const arrayBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        const workbook = new ExcelJS.Workbook();
        await workbook.xlsx.load(buffer as any);

        let allSheetData: any[] = [];
        workbook.eachSheet((worksheet) => {
            const headers: string[] = [];
            for (let column = 1; column <= worksheet.columnCount; column += 1) {
                headers.push(String(worksheet.getRow(1).getCell(column).text || `COL_${column - 1}`).trim());
            }

            const jsonData: Record<string, unknown>[] = [];
            for (let rowNumber = 2; rowNumber <= worksheet.actualRowCount; rowNumber += 1) {
                const excelRow = worksheet.getRow(rowNumber);
                if (!excelRow.hasValues) continue;
                const row: Record<string, unknown> = {};
                headers.forEach((header, index) => {
                    const cell = excelRow.getCell(index + 1);
                    const value = cell.value;
                    if (value && typeof value === 'object' && 'hyperlink' in value) row[header] = value.hyperlink;
                    else if (value && typeof value === 'object' && 'result' in value) row[header] = value.result;
                    else row[header] = value instanceof Date ? value.toISOString() : cell.text;
                });
                jsonData.push(row);
            }

            console.log(`Read ${jsonData.length} rows from sheet: ${worksheet.name}`);
            allSheetData = [...allSheetData, ...jsonData];
        });

        console.log(`Processing ${allSheetData.length} total rows from ${workbook.worksheets.length} sheets`);

        // 1. Fetch existing products for intelligent deduplication
        const existingSnapshot = await adminDb.collection('products').get();
        const skuMap = new Map<string, { id: string, data: any }>();
        const nameMap = new Map<string, { id: string, data: any }>();
        const knownBrands = collapseBrandDisplays(
            existingSnapshot.docs.map((doc) => {
                const pData = doc.data();
                return { brand: pData.brand, brandKey: pData.brandKey };
            })
        );

        existingSnapshot.forEach(doc => {
            const pData = doc.data();
            if (pData.productCode) {
                skuMap.set(normalizeDisplayField(pData.productCode).toLowerCase(), { id: doc.id, data: pData });
            }
            if (pData.name) {
                nameMap.set(normalizeDisplayField(pData.name).toLowerCase(), { id: doc.id, data: pData });
            }
        });

        const batch = adminDb.batch();
        const productsRef = adminDb.collection("products");

        let totalProcessed = 0;
        let createdCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;
        const reportLogs: any[] = [];
        const seenSkusInFile = new Set<string>();
        const seenNamesInFile = new Set<string>();

        for (const row of allSheetData as any[]) {
            const name = getRowValue(row, 'PRODUCT NAME', 'NAME', 'Product Name');
            if (!name) continue;

            const trimmedName = normalizeDisplayField(name) || String(name).trim();
            // 2. Parsing Price & Variants
            const rawPrice = getRowValue(row, 'PRODUCT PRICE', 'PRICE', 'Base Price (KES)') || "";
            const priceStr = String(rawPrice);
            const variants: ProductVariant[] = [];
            let basePrice = 0;

            let variantIndex = 0;
            const priceTokens = priceStr.split(',').map(s => s.trim());

            for (const token of priceTokens) {
                const innerMatch = /(?:Kes|KES)?\s*([\d,]{2,10})\s*(?:\((.*?)\))?/i.exec(token);
                if (innerMatch && innerMatch[1]) {
                    const cleanPrice = innerMatch[1].replace(/,/g, '');
                    const vPrice = parseFloat(cleanPrice);
                    if (!isNaN(vPrice)) {
                        let vName = (innerMatch[2] || "Standard").trim();
                        if (variantIndex === 0) basePrice = vPrice;
                        variants.push({
                            id: `v-${Date.now()}-${variantIndex}`,
                            name: vName,
                            price: vPrice,
                            stockQuantity: 100
                        });
                        variantIndex++;
                    }
                }
            }

            if (variants.length === 0 && !isNaN(parseFloat(priceStr.replace(/,/g, '')))) {
                basePrice = parseFloat(priceStr.replace(/,/g, ''));
                variants.push({ id: `v-${Date.now()}-0`, name: "Standard", price: basePrice, stockQuantity: 100 });
            }

            // 3. Metadata Extraction & Normalization — never invent a brand
            const category = canonicalCategory(normalizeDisplayField(getRowValue(row, 'CATEGORY') || "Uncategorized") || "Uncategorized");
            const subCategory = normalizeDisplayField(getRowValue(row, 'SUB CATEGORY', 'SUB-CATEGORY') || "");
            const rawBrand = getRowValue(row, 'BRAND', 'MANUFACTURER', 'Brand');
            const brandResolved = resolveProductBrand(rawBrand ?? "", knownBrands, { forceNewBrand: false });
            // Bulk: exact keys remap; fuzzy typos fold to the suggested existing brand
            const brand = brandResolved.ok ? brandResolved.brand : brandResolved.suggestedBrand;
            const brandKey = brandKeyFrom(brand);
            const productCode = normalizeDisplayField(getRowValue(row, 'PRODUCT CODE', 'SKU', 'CODE') || "");

            const nameKey = normalizeDisplayField(trimmedName).toLowerCase();
            const skuKey = productCode ? productCode.toLowerCase() : "";

            if (skuKey && seenSkusInFile.has(skuKey)) {
                skippedCount++;
                reportLogs.push({ name: trimmedName, action: 'Skipped', details: `Duplicate SKU in file: ${productCode}` });
                totalProcessed++;
                if (totalProcessed >= 490) break;
                continue;
            }
            if (!skuKey && nameKey && seenNamesInFile.has(nameKey)) {
                skippedCount++;
                reportLogs.push({ name: trimmedName, action: 'Skipped', details: 'Duplicate product name in file' });
                totalProcessed++;
                if (totalProcessed >= 490) break;
                continue;
            }
            if (skuKey) seenSkusInFile.add(skuKey);
            if (nameKey) seenNamesInFile.add(nameKey);

            // Image protection: Never extract image from Excel to avoid overwriting manual uploads
            let photo = "";

            const specData = getRowValue(row, 'SPECIFICATION', 'TECHNICAL SPECIFICATION', 'SPECS', 'Technical Specification');
            const specification = typeof specData === 'string' ? specData : (Array.isArray(specData) ? specData.join(', ') : "");

            let featuresCol = getRowValue(row, 'FEATURES', 'HIGHLIGHTS', 'KEY FEATURES', 'Features (One per line)');
            let features: string[] = [];
            if (featuresCol) {
                features = String(featuresCol).split(/[,\n]/).map(f => f.trim()).filter(Boolean);
            } else {
                const description = String(getRowValue(row, 'PRODUCT DISCRIPTION', 'DESCRIPTION', 'Product Description') || "");
                const bulletMatches = description.match(/[•*-]\s*(.*?)(?=\n|[•*-]|$)/g);
                if (bulletMatches) {
                    features = bulletMatches.map(m => m.replace(/^[•*-]\s*/, '').trim()).filter(f => f.length > 3);
                }
            }

            const newProductData: any = {
                name: trimmedName,
                description: getRowValue(row, 'PRODUCT DISCRIPTION', 'DESCRIPTION', 'PRODUCT DESCRIPTION', 'Product Description') || "",
                specification: specification,
                howToUse: getRowValue(row, 'HOW TO USE', 'DIRECTIONS', 'USE', 'How To Use / Guide', 'GUIDE', 'USAGE', 'INSTRUCTIONS', 'How to use') || "",
                features: features.length > 0 ? features : ["Quality Guaranteed", "Farmer Choice"],
                price: basePrice,
                category: category,
                subCategory: subCategory,
                brand: brand,
                brandKey: brandKey,
                productCode: productCode,
                image: (photo && (String(photo).startsWith('http') || String(photo).startsWith('/')))
                    ? photo
                    : "", // Only set image if it's a valid link
                inStock: true,
                stockQuantity: 100,
                lowStockThreshold: 10,
                variants: variants.length > 1 ? variants : [],
                weight: parseFloat(getRowValue(row, 'WEIGHT', 'ITEM WEIGHT', 'KG') || "0") || 0,
                tags: [category, subCategory, productCode, brand].filter(Boolean).map(t => String(t)),
                lastUpdated: admin.firestore.FieldValue.serverTimestamp()
            };

            // 4. Multi-Stage Intelligent Deduplication (SKU First, then Normalized Name)
            let existing: { id: string, data: any } | undefined = undefined;

            if (skuKey) {
                existing = skuMap.get(skuKey);
            }

            if (!existing) {
                existing = nameMap.get(nameKey);
            }

            if (existing) {
                const existingData = existing.data;

                // Protect Image: Never update image from Excel if it exists in DB
                if (existingData.image) {
                    newProductData.image = existingData.image;
                } else if (!newProductData.image || newProductData.image === "") {
                    // Fallback to placeholder ONLY if no image at all
                    newProductData.image = `https://placehold.co/600x600?text=${encodeURIComponent(trimmedName)}`;
                }

                const hasChanged =
                    existingData.price !== newProductData.price ||
                    existingData.description !== newProductData.description ||
                    existingData.category !== newProductData.category ||
                    existingData.subCategory !== newProductData.subCategory ||
                    existingData.brand !== newProductData.brand ||
                    (existingData.brandKey || brandKeyFrom(existingData.brand)) !== newProductData.brandKey ||
                    existingData.productCode !== newProductData.productCode ||
                    existingData.specification !== newProductData.specification ||
                    existingData.howToUse !== newProductData.howToUse ||
                    JSON.stringify(existingData.features) !== JSON.stringify(newProductData.features) ||
                    JSON.stringify(existingData.variants) !== JSON.stringify(newProductData.variants);

                if (hasChanged) {
                    const docRef = productsRef.doc(existing.id);
                    batch.update(docRef, newProductData);
                    updatedCount++;
                    reportLogs.push({ name: trimmedName, action: 'Updated', details: 'Changes detected in pricing, brand, or specs' });
                    const updatedRecord = { id: existing.id, data: { ...existingData, ...newProductData } };
                    if (skuKey) skuMap.set(skuKey, updatedRecord);
                    nameMap.set(nameKey, updatedRecord);
                } else {
                    skippedCount++;
                    reportLogs.push({ name: trimmedName, action: 'Skipped', details: 'Data is already up to date' });
                }
            } else {
                // New Product
                if (!newProductData.image) {
                    newProductData.image = `https://placehold.co/600x600?text=${encodeURIComponent(trimmedName)}`;
                }
                const docRef = productsRef.doc();
                newProductData.createdAt = admin.firestore.FieldValue.serverTimestamp();
                newProductData.rating = 5;
                newProductData.reviews = 0;
                batch.set(docRef, newProductData);
                createdCount++;
                reportLogs.push({ name: trimmedName, action: 'Created', details: brand ? `New product (${brand})` : 'New product added to catalog' });
                const createdRecord = { id: docRef.id, data: newProductData };
                if (skuKey) skuMap.set(skuKey, createdRecord);
                nameMap.set(nameKey, createdRecord);
                if (brand && !knownBrands.some((b) => brandKeyFrom(b) === brandKey)) {
                    knownBrands.push(brand);
                }
            }

            totalProcessed++;
            if (totalProcessed >= 490) break;
        }

        if (totalProcessed > 0) {
            await batch.commit();
        }

        console.log(`Bulk upload successful: ${totalProcessed} total, ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped`);
        return {
            success: true,
            summary: {
                total: totalProcessed,
                created: createdCount,
                updated: updatedCount,
                skipped: skippedCount
            },
            logs: reportLogs
        };

    } catch (error: any) {
        console.error("Bulk upload action error:", error);
        return { success: false, error: error.message || "An error occurred during upload" };
    }
}

export async function getAllProducts(idToken?: string | null) {
    const auth = await requireCatalogueActor(undefined, idToken);
    if (!auth.ok) {
        return { success: false, error: auth.message || 'Catalogue permission required' };
    }

    try {
        const snapshot = await adminDb.collection('products').get();
        const products = snapshot.docs.map((doc) =>
            toPlainExportValue({ id: doc.id, ...doc.data() })
        );
        return { success: true, products };
    } catch (error: any) {
        console.error("Error fetching products for export:", error);
        return { success: false, error: error.message };
    }
}
