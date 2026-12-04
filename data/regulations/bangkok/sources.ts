import { sourceDocumentSchema, type SourceDocument } from "../schema";

/**
 * Every document a rule cites. `inspectedUrl` is the copy actually read for
 * this project; see docs/regulations.md for how each was checked.
 */
const documents: SourceDocument[] = [
  {
    id: "bkk-cp-2556",
    titleTh: "กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. ๒๕๕๖",
    titleEn: "Ministerial Regulation Enforcing the Bangkok Comprehensive Plan B.E. 2556 (2013)",
    layer: "zoning",
    instrument: "Ministerial Regulation under the Town Planning Act B.E. 2518",
    gazette: "Royal Gazette vol. 130, part 41 Kor, 16 May 2013, pp. 1–80",
    officialUrl: "https://www.ratchakitcha.soc.go.th/DATA/PDF/2556/A/041/1.PDF",
    inspectedUrl: "https://download.asa.or.th/03media/04law/cpa/mr56-bma.pdf",
    inspectedCopy: "gazette-facsimile",
    inspectedOn: "2026-12-04",
    effectiveFrom: "2013-05-16",
    inForce: "in-force-pending-replacement",
    inForceNote:
      "Clause 1 limits the regulation to five years, but it remains the plan applied in Bangkok: the 4th revision was approved by the BMA on 9 Apr 2026, finished its 90-day public notice on 9 Nov 2026 and is expected to take effect in 2027. The legal mechanism that kept the 2013 plan in force past 2018 was not traced to a primary text (see docs/assumptions.md A-01).",
  },
  {
    id: "bma-bc-2544",
    titleTh: "ข้อบัญญัติกรุงเทพมหานคร เรื่อง ควบคุมอาคาร พ.ศ. 2544",
    titleEn: "Bangkok Metropolitan Ordinance on Building Control B.E. 2544 (2001)",
    layer: "building-control",
    instrument: "BMA ordinance under ss. 9–10 of the Building Control Act B.E. 2522",
    inspectedUrl: "https://download.asa.or.th/03media/04law/cba/bb/bb44-03.pdf",
    inspectedCopy: "consolidated-text",
    inspectedOn: "2026-12-04",
    inForce: "in-force",
    inForceNote:
      "Text compiled by the Association of Siamese Architects (PDF dated 8 Jan 2024), with no amendment notes on the clauses used. Amendments after that date were not checked (docs/assumptions.md A-02).",
  },
  {
    id: "mr-33-2535",
    titleTh: "กฎกระทรวง ฉบับที่ 33 (พ.ศ. 2535) ออกตามความในพระราชบัญญัติควบคุมอาคาร พ.ศ. 2522",
    titleEn: "Ministerial Regulation No. 33 (B.E. 2535) — high-rise and extra-large buildings",
    layer: "building-control",
    instrument: "Ministerial Regulation under the Building Control Act B.E. 2522, as amended by MR No. 50 (B.E. 2540) and No. 69 (B.E. 2564)",
    inspectedUrl: "https://download.asa.or.th/03media/04law/cba/mr/mr35-33-upd69.pdf",
    inspectedCopy: "consolidated-text",
    inspectedOn: "2026-12-04",
    inForce: "in-force",
    inForceNote:
      "ASA consolidated text including amendments up to MR No. 69 (B.E. 2564). Clauses 2–6 used here carry the amendment notes of MR No. 50 (B.E. 2540).",
  },
  {
    id: "bkk-zoning-map-2556",
    titleTh: "แผนผังกำหนดการใช้ประโยชน์ที่ดิน ผังเมืองรวมกรุงเทพมหานคร พ.ศ. 2556",
    titleEn: "Bangkok Comprehensive Plan 2013 — land use zoning map (BMA GIS service DOL/LupDolWms, layer 1)",
    layer: "zoning",
    instrument: "Map annexed to the ministerial regulation, as published by the BMA",
    officialUrl: "http://3d-cpd.bangkok.go.th/ArcGIS/rest/services/DOL/LupDolWms/MapServer/1",
    inspectedUrl:
      "https://raw.githubusercontent.com/Kanesuan/KNS.MAP/5bcb4bc36846cdcc9cfb662ac0f954aa841e449a/public/data/bkk-zoning-current.geojson",
    inspectedCopy: "official-dataset",
    inspectedOn: "2026-12-04",
    inForce: "in-force-pending-replacement",
    inForceNote:
      "The official host reset connections from our network, so the layer was taken from a third-party extraction of the same service (2026-10-10), pinned to a commit. Zone counts match the plan text exactly (e.g. ย.9: 30 areas, ย.8: 26).",
  },
  {
    id: "lorenz-nl221",
    titleTh: "—",
    titleEn: "Lorenz & Partners, Newsletter No. 221: Basic Conditions for Building Construction in Thailand (Jan 2019)",
    layer: "secondary",
    instrument: "Law-firm newsletter (secondary, English summary; disclaims accuracy)",
    inspectedUrl:
      "https://www.lorenz-partners.com/wp-content/uploads/2019/01/NL221E-Basic-Conditions-for-Building-Construction-in-Thailand-Jan19.pdf",
    inspectedCopy: "secondary-summary",
    inspectedOn: "2026-12-04",
    inForce: "unknown",
    inForceNote: "Used only to cross-check translations; never as the source of a value.",
  },
];

export const SOURCES: ReadonlyMap<string, SourceDocument> = new Map(
  documents.map((d) => [d.id, sourceDocumentSchema.parse(d)]),
);

export function getSource(id: string): SourceDocument {
  const doc = SOURCES.get(id);
  if (!doc) throw new Error(`Unknown source document: ${id}`);
  return doc;
}
