/**
 * Sample data for the demo mode: about 470 invented expenses covering every status, alert and family
 * (each status, each alert, all eight families, several stores and practitioners, trips, recurring models, a year and a half of history
 * so that the statistics have something to show).
 * Built with the real actions, so the journals read exactly like real ones.
 * Dates are relative to `today`, so late items and alerts always make sense.
 */
import type { Budget, Category, Claim, Doc, Recurring, RefundMode, Source, Ymd } from "../domain/types";
import { budgetStatus } from "../domain/budget";
import { generateDue } from "../domain/recurring";
import type { ClaimInput } from "../domain/actions";
import * as A from "../domain/actions";
import * as D from "../domain/documents";
import { sampleFile } from "./demoFiles";
import { addDays, addMonths } from "../domain/dates";
import { plainMoney, toCents } from "../domain/money";
import { getLang } from "../domain/locale";

type Line = [Source, number, Ymd];

export function buildDemoDoc(today: Ymd): Doc {
  const fr = getLang() === "fr";
  /** English / French text. */
  const L = (en: string, frText: string) => (fr ? frText : en);
  const d = (n: number) => addDays(today, n);
  const at = (day: Ymd, hour = 9) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`).getTime();

  const input = (p: {
    date: Ymd; label: string; category: Category; amount: number; lines: Line[];
    store?: string; practitioner?: string; subcategory?: string; beneficiary?: string; project?: string; ref?: string; refundMode?: RefundMode; returnBy?: Ymd;
    needsRequest?: boolean; claimBy?: Ymd; notes?: string;
  }): ClaimInput => ({
    date: p.date, label: p.label, category: p.category, store: p.store ?? "", practitioner: p.practitioner ?? "", subcategory: p.subcategory ?? "", beneficiary: p.beneficiary ?? "", project: p.project ?? "",
    amount: toCents(p.amount), ref: p.ref ?? "", notes: p.notes ?? "", returnBy: p.returnBy ?? "", returnedDate: "", tracking: "",
    refundMode: p.refundMode ?? "original_payment", needsRequest: p.needsRequest ?? false, claimBy: p.claimBy ?? "", sentDate: "",
    items: p.lines.map(([source, euros, due]) => ({ id: A.newId(), source, expected: toCents(euros), due })),
  });
  const create = (p: Parameters<typeof input>[0]): Claim => A.createClaim(input(p), at(p.date));
  const receive = (c: Claim, line: number, euros: number, day: Ymd, writeOff = false) =>
    A.recordReceipt(c, c.items[line]!.id, toCents(euros), day, writeOff, at(day, 11));
  const archive = (c: Claim, day: Ymd) => A.archiveClaim(c, today, at(day, 12));
  /** An optional checklist: each name, with the day it was sent or "" when it was not. */
  const withDocs = (c: Claim, docs: [label: string, sent: Ymd][], added: Ymd) =>
    docs.reduce((x, [label, sent], k) => {
      const y = D.addDoc(x, label, at(added, 18) + k);
      return sent ? D.setDocSent(y, y.docs!.at(-1)!.id, true, sent, at(sent, 19) + k) : y;
    }, c);
  const withFile = (c: Claim, kind: "picture" | "pdf", name: string, doc: number, added: Ymd) =>
    D.addAttachment(c, { ...sampleFile(kind, name), docId: c.docs![doc]!.id }, at(added, 20));
  const SS: Source = "social_security";
  const MU: Source = "mutuelle";
  const RT: Source = "retailer";

  const claims: Claim[] = [];

  // ---------------- Health ----------------
  // 1. Fully refunded, then archived.
  claims.push(archive(receive(receive(create({
    date: d(-75), label: L("Dr Martin, consultation", "Dr Martin, consultation"), category: "gp", amount: 30, ref: "FS-1042", practitioner: "Dr Martin",
    lines: [[SS, 20, d(-68)], [MU, 9, d(-61)]],
  }), 0, 20, d(-66)), 1, 9, d(-60)), d(-30)));

  // 2. Mutuelle is late; chased by phone, with a note.
  {
    let c = receive(create({
      date: d(-35), label: L("Dr Martin, consultation", "Dr Martin, consultation"), category: "gp", amount: 30, ref: "FS-1187", practitioner: "Dr Martin",
      lines: [[SS, 20, d(-28)], [MU, 9, d(-21)]],
    }), 0, 20, d(-27));
    c = A.recordChase(c, c.items[1]!.id, d(-5), L("Phoned the mutuelle: payment in progress", "Appel à la mutuelle : paiement en cours"), "", at(d(-5), 14));
    c = A.addNote(c, d(-3), L("They asked for the care form again", "Ils ont redemandé la feuille de soins"), at(d(-3), 10));
    // Its documents: the care form was sent again, the statement is still to be found. Nothing is flagged because of that.
    c = withDocs(c, [[L("Care sheet", "Feuille de soins"), d(-2)], [L("Reimbursement statement", "Relevé de remboursement"), ""]], d(-3));
    claims.push(withFile(c, "picture", L("example-care-sheet.png", "exemple-feuille-de-soins.png"), 0, d(-2)));
  }

  // 3. Partial: Sécurité sociale paid, Mutuelle still expected (not late).
  claims.push(receive(create({
    date: d(-6), label: L("Dr Leroy, dermatologist", "Dr Leroy, dermatologue"), category: "specialist", amount: 60,
    practitioner: "Dr Leroy", lines: [[SS, 25, d(1)], [MU, 20, d(8)]],
  }), 0, 25, d(-1)));

  // 4. Short payment accepted as out-of-pocket.
  claims.push(receive(receive(create({
    date: d(-120), label: L("Dr Petit, cardiologist", "Dr Petit, cardiologue"), category: "specialist", amount: 80, practitioner: "Dr Petit",
    lines: [[SS, 30, d(-113)], [MU, 30, d(-106)]],
  }), 0, 30, d(-112)), 1, 15, d(-100), true));

  // 5. Refused by the mutuelle.
  {
    const c = create({ date: d(-95), label: L("Osteopath", "Ostéopathe"), category: "specialist", amount: 60, practitioner: "Mme Bernard", lines: [[MU, 25, d(-88)]] });
    claims.push(A.refuseItem(c, c.items[0]!.id, L("Not covered by the contract", "Non couvert par le contrat"), at(d(-80))));
  }

  // 6. Care form still to send (deadline in 25 days).
  claims.push(create({
    date: d(-3), label: L("Blood test", "Analyse de sang"), category: "lab_tests", amount: 42.6, practitioner: "Laboratoire Central",
    needsRequest: true, claimBy: d(25), lines: [[SS, 25.56, d(4)], [MU, 17.04, d(11)]],
  }));

  // 7. Paper claim whose deadline has passed.
  claims.push(create({
    date: d(-100), label: L("Dental check-up (paper claim)", "Contrôle dentaire (demande papier)"), category: "dental_optical", amount: 55, practitioner: "Dr Roux",
    needsRequest: true, claimBy: d(-2), lines: [[SS, 33, d(-93)], [MU, 22, d(-86)]],
  }));

  // 8. Pharmacy, fully refunded.
  claims.push(receive(receive(create({
    date: d(-20), label: L("Pharmacy, prescription", "Pharmacie, ordonnance"), category: "pharmacy", amount: 18.4,
    lines: [[SS, 12, d(-13)], [MU, 6.4, d(-6)]],
  }), 0, 12, d(-14)), 1, 6.4, d(-8)));

  // 9. Pharmacy, Sécurité sociale one day late.
  claims.push(create({
    date: d(-8), label: L("Pharmacy", "Pharmacie"), category: "pharmacy", amount: 24.9,
    lines: [[SS, 16, d(-1)], [MU, 8.9, d(6)]],
  }));

  // 10. Glasses: Mutuelle paid only 60 of 150, balance being chased.
  {
    let c = receive(receive(create({
      date: d(-45), label: L("Glasses", "Lunettes"), category: "dental_optical", amount: 349, ref: "OPT-2291",
      lines: [[SS, 12.5, d(-38)], [MU, 150, d(-31)]],
    }), 0, 12.5, d(-37)), 1, 60, d(-24));
    c = A.recordChase(c, c.items[1]!.id, d(-10), L(`Asked for the missing ${plainMoney(9000)}`, `Demande du solde de ${plainMoney(9000)}`), "", at(d(-10), 15));
    claims.push(c);
  }

  // 11. Dentist, fully refunded, archived.
  claims.push(archive(receive(receive(create({
    date: d(-200), label: L("Dentist, filling", "Dentiste, soin"), category: "dental_optical", amount: 120, practitioner: "Dr Roux",
    lines: [[SS, 70, d(-193)], [MU, 50, d(-186)]],
  }), 0, 70, d(-190)), 1, 50, d(-184)), d(-150)));

  // 12. MRI scan, fully refunded.
  claims.push(receive(receive(create({
    date: d(-150), label: L("MRI scan", "IRM"), category: "lab_tests", amount: 69, practitioner: "Centre d'imagerie Nord",
    lines: [[SS, 48.3, d(-143)], [MU, 20.7, d(-136)]],
  }), 0, 48.3, d(-141)), 1, 20.7, d(-135)));

  // Previous year, for the totals by year.
  claims.push(archive(receive(receive(create({
    date: d(-420), label: L("Dr Martin, consultation", "Dr Martin, consultation"), category: "gp", amount: 30,
    practitioner: "DR MARTIN", lines: [[SS, 20, d(-413)], [MU, 9, d(-406)]],
  }), 0, 20, d(-411)), 1, 9, d(-405)), d(-380)));
  claims.push(archive(receive(receive(create({
    date: d(-400), label: L("Dr Leroy, dermatologist", "Dr Leroy, dermatologue"), category: "specialist", amount: 60,
    practitioner: "Dr Leroy", lines: [[SS, 25, d(-393)], [MU, 20, d(-386)]],
  }), 0, 25, d(-391)), 1, 20, d(-384)), d(-360)));
  claims.push(receive(receive(create({
    date: d(-390), label: L("Pharmacy", "Pharmacie"), category: "pharmacy", amount: 15.6,
    lines: [[SS, 10, d(-383)], [MU, 5.6, d(-376)]],
  }), 0, 10, d(-381)), 1, 5.6, d(-375)));

  // ---------------- Shopping ----------------
  // 14. Returned and refunded on the card.
  {
    let c = create({
      date: d(-40), label: L("Running shoes", "Chaussures de course"), category: "item_return", store: "Decathlon",
      subcategory: L("Sport", "Sport"), amount: 120, returnBy: d(-33), lines: [[RT, 120, ""]],
    });
    c = A.markReturned(c, d(-34), "FR-482913", d(-20), at(d(-34), 16));
    claims.push(receive(c, 0, 120, d(-27)));
  }
  // 15. To return soon (alert).
  claims.push(create({
    date: d(-15), label: L("Tent", "Tente"), category: "item_return", store: "decathlon", subcategory: L("Sport", "Sport"),
    amount: 189, returnBy: d(3), lines: [[RT, 189, ""]],
  }));
  // 16. Returned, refund late, chased by e-mail.
  {
    let c = create({
      date: d(-25), label: L("Backpack", "Sac à dos"), category: "item_return", store: "DECATHLON", subcategory: L("Sport", "Sport"),
      amount: 49, returnBy: d(-10), lines: [[RT, 49, ""]],
    });
    c = A.markReturned(c, d(-12), "FR-519044", d(-5), at(d(-12), 16));
    c = withDocs(c, [[L("Invoice", "Facture"), d(-12)], [L("Return proof", "Preuve de retour"), d(-12)], [L("Return slip", "Bordereau de retour"), ""]], d(-12));
    c = withFile(c, "pdf", L("example-return-proof.pdf", "exemple-preuve-de-retour.pdf"), 1, d(-12));
    claims.push(A.recordChase(c, c.items[0]!.id, d(-2), L("E-mailed customer service", "E-mail au service client"), "", at(d(-2), 9)));
  }
  // 17. Refunded as store credit.
  {
    let c = create({
      date: d(-60), label: L("Jacket", "Veste"), category: "item_return", store: "Zara", subcategory: L("Clothes", "Vêtements"),
      amount: 79.9, refundMode: "store_credit", returnBy: d(-50), lines: [[RT, 79.9, ""]],
    });
    c = A.markReturned(c, d(-55), "ES-77120", d(-41), at(d(-55), 16));
    claims.push(receive(c, 0, 79.9, d(-45)));
  }
  // 18. Return deadline already passed (alert).
  claims.push(create({
    date: d(-12), label: L("Coat", "Manteau"), category: "item_return", store: "Zara", subcategory: L("Clothes", "Vêtements"),
    amount: 119.9, returnBy: d(-1), lines: [[RT, 119.9, ""]],
  }));
  // 19. Returned, refund expected in 2 days.
  {
    let c = create({
      date: d(-30), label: L("Headphones", "Casque audio"), category: "item_return", store: "Fnac", subcategory: L("Electronics", "Électronique"),
      amount: 159, returnBy: d(-22), lines: [[RT, 159, ""]],
    });
    c = A.markReturned(c, d(-25), "", d(2), at(d(-25), 16));
    claims.push(A.addNote(c, d(-25), L("Parcel handed to the carrier", "Colis remis au transporteur"), at(d(-25), 17)));
  }
  // 20. Simple refund, no sub-category.
  {
    let c = create({ date: d(-80), label: L("Gift", "Cadeau"), category: "item_return", store: "Amazon", amount: 35, returnBy: d(-72), lines: [[RT, 35, ""]] });
    c = A.markReturned(c, d(-76), "", d(-62), at(d(-76), 16));
    claims.push(receive(c, 0, 35, d(-70)));
  }
  // 21. Return fee kept by the shop: gap accepted as out-of-pocket.
  {
    let c = create({
      date: d(-55), label: L("Kitchen scale", "Balance de cuisine"), category: "item_return", store: "Amazon", subcategory: L("Home", "Maison"),
      amount: 29.99, returnBy: d(-48), lines: [[RT, 29.99, ""]],
    });
    c = A.markReturned(c, d(-50), "", d(-36), at(d(-50), 16));
    claims.push(receive(c, 0, 20, d(-40), true));
  }
  // 22. Return deadline far away: nothing to do yet.
  claims.push(create({
    date: d(-10), label: L("Lamp", "Lampe"), category: "item_return", store: "IKEA", subcategory: L("Home", "Maison"),
    amount: 45, returnBy: d(20), lines: [[RT, 45, ""]],
  }));
  // Previous year.
  {
    let c = create({
      date: d(-395), label: L("Winter boots", "Bottes d'hiver"), category: "item_return", store: "Zara", subcategory: L("Clothes", "Vêtements"),
      amount: 89, returnBy: d(-388), lines: [[RT, 89, ""]],
    });
    c = A.markReturned(c, d(-390), "", d(-376), at(d(-390), 16));
    claims.push(archive(receive(c, 0, 89, d(-380)), d(-350)));
  }

  // ---------------- Other ----------------
  claims.push(receive(create({
    date: d(-33), label: L("Vet visit", "Vétérinaire"), category: "other", subcategory: L("Pets", "Animaux"), amount: 60,
    lines: [["other" as Source, 30, d(-26)]],
  }), 0, 30, d(-25)));

  // ---------------- Travel, family, groceries, kept purchases, other care ----------------
  const GR: Source = "grant";
  // A trip: some expenses with a grant expected (late, then received), others only tracked.
  claims.push(withFile(withDocs(create({
    date: d(-50), label: L("Train to the conference", "Train pour le congrès"), category: "travel", subcategory: L("Transport", "Transport"), project: L("Conference trip", "Congrès"), 
    beneficiary: L("Me", "Moi"), amount: 148, lines: [[GR, 100, d(-10)]],
  }), [[L("Receipt", "Facture"), d(-45)], [L("Certificate of attendance", "Attestation de présence"), ""]], d(-45)), "picture", L("example-ticket.png", "exemple-billet.png"), 0, d(-45)));
  claims.push(receive(create({
    date: d(-48), label: L("Hotel, 2 nights", "Hôtel, 2 nuits"), category: "travel", subcategory: L("Accommodation", "Hébergement"), project: L("Conference trip", "Congrès"), 
    beneficiary: L("Me", "Moi"), amount: 210, lines: [[GR, 150, d(-15)]],
  }), 0, 150, d(-20)));
  claims.push(create({ date: d(-47), label: L("Lunch on site", "Déjeuner sur place"), category: "travel", subcategory: L("Meals on site", "Restauration sur place"), project: L("Conference trip", "Congrès"), beneficiary: L("Me", "Moi"), amount: 24.5, lines: [] }));
  claims.push(create({ date: d(-46), label: L("Motorway tolls", "Péages"), category: "travel", subcategory: L("Tolls", "Péages"), project: L("Conference trip", "Congrès"), amount: 18.2, lines: [] }));
  claims.push(create({ date: d(-1), label: L("Supermarket", "Supermarché"), category: "groceries", subcategory: L("Food", "Alimentation"), amount: 86.4, lines: [] }));
  claims.push(create({ date: d(-4), label: L("Supermarket", "Supermarché"), category: "groceries", subcategory: L("Food", "Alimentation"), amount: 64.1, lines: [] }));
  claims.push(create({ date: d(-6), label: L("Cleaning products", "Produits ménagers"), category: "groceries", subcategory: L("Household products", "Produits ménagers"), amount: 23.7, lines: [] }));
  claims.push(create({ date: d(-12), label: L("Birthday gift", "Cadeau d'anniversaire"), category: "family", subcategory: L("Gift", "Cadeau"), beneficiary: "Léa", amount: 45, lines: [] }));
  claims.push(create({ date: d(-20), label: L("Help with the rent", "Aide pour le loyer"), category: "family", subcategory: L("Financial help", "Aide financière"), beneficiary: L("Dad", "Papa"), amount: 200, lines: [] }));
  // Last month's groceries, so that the live view has something to compare with.
  const lastMonth = addMonths(today, -1).slice(0, 7);
  for (const [day, label, sub, amount] of [
    ["03", L("Supermarket", "Supermarché"), L("Food", "Alimentation"), 74.2], ["09", L("Market", "Marché"), L("Food", "Alimentation"), 38.5],
    ["17", L("Supermarket", "Supermarché"), L("Food", "Alimentation"), 91.1], ["24", L("Cleaning products", "Produits ménagers"), L("Household products", "Produits ménagers"), 22.4],
  ] as const) claims.push(create({ date: `${lastMonth}-${day}`, label, category: "groceries", subcategory: sub, amount, lines: [] }));
  // Today's groceries, so that the current month's budget always has something to show.
  claims.push(create({ date: d(0), label: L("Market", "Marché"), category: "groceries", subcategory: L("Food", "Alimentation"), amount: 52.3, lines: [] }));
  claims.push(create({ date: d(0), label: L("Bakery and butcher", "Boulangerie et boucherie"), category: "groceries", subcategory: L("Food", "Alimentation"), amount: 61.8, lines: [] }));
  claims.push(create({ date: d(0), label: L("Drugstore", "Droguerie"), category: "groceries", subcategory: L("Hygiene", "Hygiène"), amount: 44, lines: [] }));
  claims.push(create({ date: d(-9), label: L("Desk lamp", "Lampe de bureau"), category: "purchase", store: "IKEA", subcategory: L("Furniture", "Mobilier"), project: L("Home office", "Bureau à la maison"), amount: 29.99, lines: [] }));
  claims.push(receive(create({
    date: d(-30), label: L("Physiotherapy session", "Séance de kiné"), category: "physio", practitioner: "M. Girard", beneficiary: "Léa", amount: 25,
    lines: [[SS, 16.1, d(-23)], [MU, 8.9, d(-16)]],
  }), 0, 16.1, d(-22)));
  claims.push(create({ date: d(-15), label: L("Health insurance, monthly fee", "Mutuelle, cotisation mensuelle"), category: "insurance", amount: 62, lines: [] }));

  // ---------------- Cancelled ----------------
  {
    const c = create({ date: d(-14), label: L("Check-up, cancelled appointment", "Bilan, rendez-vous annulé"), category: "gp", amount: 9, practitioner: "Dr Martin", lines: [[SS, 6, d(-7)]] });
    claims.push(A.cancelClaim(c, L("Deposit paid back by the practice", "Acompte rendu par le cabinet"), at(d(-13))));
  }

  // ---------------- Cases the main list does not reach ----------------
  // A claim sent a while ago, refunded in two payments that add up (a second payment completes the first).
  {
    let c = create({
      date: d(-70), label: L("Dental crown", "Couronne dentaire"), category: "dental_optical", amount: 420, practitioner: "Dr Roux", notes: L("Quote no. 2291, 3 visits", "Devis n° 2291, 3 séances"),
      needsRequest: true, claimBy: d(-10), lines: [[SS, 107.5, d(-60)], [MU, 250, d(-45)]],
    });
    c = A.markSent(c, d(-68), L("By post", "Par courrier"), at(d(-68), 10));
    c = receive(c, 0, 107.5, d(-58));
    c = receive(c, 1, 150, d(-40)); // a first payment of the mutuelle
    c = receive(c, 1, 100, d(-12)); // and the balance, added to it
    claims.push(c);
  }
  // A claim sent, now waiting for the payment.
  claims.push(A.markSent(create({ date: d(-9), label: L("Orthodontist, quarterly fee", "Orthodontiste, honoraires du trimestre"), category: "dental_optical", amount: 180, practitioner: "Dr Roux", beneficiary: "Léa",
    needsRequest: true, claimBy: d(60), lines: [[SS, 70, d(5)], [MU, 90, d(14)]] }), d(-7), L("Online", "En ligne"), at(d(-7), 10)));
  // A refund by another mode, and a refusal that was archived, and an archived cancellation.
  claims.push(receive(A.markReturned(create({ date: d(-110), label: L("Camping stove", "Réchaud de camping"), category: "item_return", store: "Decathlon", subcategory: L("Sport", "Sport"), amount: 64, refundMode: "other", returnBy: d(-100), lines: [[RT, 64, ""]] }), d(-104), "", d(-90), at(d(-104), 16)), 0, 64, d(-92)));
  {
    const c = create({ date: d(-210), label: L("Hearing test", "Bilan auditif"), category: "specialist", amount: 85, practitioner: "Dr Petit", lines: [[MU, 40, d(-200)]] });
    claims.push(archive(A.refuseItem(c, c.items[0]!.id, L("Not covered", "Non couvert"), at(d(-190))), d(-185)));
  }
  claims.push(archive(A.cancelClaim(create({ date: d(-130), label: L("Wrong shop order", "Commande au mauvais endroit"), category: "purchase", store: "Fnac", amount: 39, lines: [] }), L("Ordered by mistake", "Commandé par erreur"), at(d(-129))), d(-120)));
  // Home-office campaign: several purchases against one budget.
  for (const [off, label, euros] of [[-22, L("Monitor stand", "Support d'écran"), 34.9], [-17, L("Keyboard", "Clavier"), 79], [-5, L("Office chair", "Chaise de bureau"), 189]] as const) {
    claims.push(create({ date: d(off), label, category: "purchase", store: off === -17 ? "Fnac" : "IKEA", subcategory: L("Furniture", "Mobilier"), project: L("Home office", "Bureau à la maison"), amount: euros, lines: [] }));
  }
  // Booked ahead: dated in the future, so the budget counts it but the live view does not yet.
  claims.push(create({ date: d(6), label: L("Train, next trip", "Train, prochain voyage"), category: "travel", subcategory: L("Transport", "Transport"), project: L("Spring trip", "Voyage de printemps"), beneficiary: L("Me", "Moi"), amount: 96, lines: [[GR, 60, d(40)]] }));
  claims.push(create({ date: d(8), label: L("Hotel deposit", "Acompte hôtel"), category: "travel", subcategory: L("Accommodation", "Hébergement"), project: L("Spring trip", "Voyage de printemps"), beneficiary: L("Me", "Moi"), amount: 120, lines: [] }));

  // ---------------- A year and a half of routine, for the statistics ----------------
  // Small deterministic generator: the same demo every day, whatever the language.
  const generator = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let rand = generator(20260101);
  const between = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const shops = [L("Supermarket", "Supermarché"), L("Market", "Marché"), L("Bakery", "Boulangerie"), L("Organic shop", "Magasin bio")];
  const food = L("Food", "Alimentation");
  for (let back = 560; back > 36; back -= 1) {
    const day = d(-back);
    const wd = new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
    // Groceries: mostly weekends and Wednesday evenings.
    if ((wd === 6 && rand() < 0.8) || (wd === 0 && rand() < 0.35) || (wd === 3 && rand() < 0.3)) {
      claims.push(create({ date: day, label: pick(shops), category: "groceries", subcategory: rand() < 0.15 ? L("Household products", "Produits ménagers") : food, amount: between(18, wd === 6 ? 120 : 55), lines: [] }));
    }
    // One family expense or two a month.
    if (back % 29 === 0) claims.push(create({ date: day, label: pick([L("School supplies", "Fournitures scolaires"), L("Birthday gift", "Cadeau d'anniversaire"), L("Swimming lessons", "Cours de natation")]), category: "family", subcategory: pick([L("Gift", "Cadeau"), L("School", "École"), L("Activities", "Activités")]), beneficiary: pick(["Léa", "Léa", L("Dad", "Papa")]), amount: between(15, 160), lines: [] }));
    // Kept purchases from time to time, in a few stores.
    if (back % 41 === 0) claims.push(create({ date: day, label: pick([L("Shirt", "Chemise"), L("Books", "Livres"), L("Kitchen tools", "Ustensiles de cuisine")]), category: "purchase", store: pick(["Fnac", "Zara", "IKEA", "Decathlon"]), subcategory: pick([L("Clothes", "Vêtements"), L("Culture", "Culture"), L("Home", "Maison")]), amount: between(12, 140), lines: [] }));
    // Health: a visit every three weeks or so, refunded after a delay that depends on who pays.
    if (back % 23 === 5) {
      const cat = pick(["gp", "gp", "specialist", "pharmacy", "dental_optical"] as const);
      const price = cat === "specialist" ? between(50, 90) : cat === "dental_optical" ? between(60, 240) : cat === "pharmacy" ? between(8, 40) : 30;
      const ss = Math.round(price * 0.6 * 100) / 100;
      const mu = Math.round((price - ss) * 0.8 * 100) / 100;
      const ssDelay = Math.floor(between(3, 12));
      const muDelay = ssDelay + Math.floor(between(4, 30)); // the mutuelle is slower and sometimes late
      const made = create({
        date: day, label: pick([L("Consultation", "Consultation"), L("Check-up", "Contrôle"), L("Prescription", "Ordonnance")]), category: cat,
        practitioner: cat === "pharmacy" ? "" : pick(["Dr Martin", "Dr Martin", "Dr Leroy", "Dr Roux"]), beneficiary: pick([L("Me", "Moi"), L("Me", "Moi"), "Léa"]), amount: price,
        lines: [[SS, ss, addDays(day, 7)], [MU, mu, addDays(day, 21)]],
      });
      claims.push(receive(receive(made, 0, ss, addDays(day, ssDelay)), 1, mu, addDays(day, muDelay)));
    }
  }

  // Restaurants & cafés (many small amounts) and leisure (fewer, larger), up to yesterday. A sequence of their own: the rest stays as it was.
  rand = generator(20260202);
  const ME = L("Me", "Moi"), COUPLE = L("Couple", "Couple"), KIDS = L("Children", "Enfants");
  const everyday = (date: Ymd, category: "dining" | "leisure", label: string, subcategory: string, beneficiary: string, amount: number, project = "") =>
    claims.push(create({ date, label, category, subcategory, beneficiary, amount, project, lines: [] }));
  const cafe = L("Café", "Café"), snack = L("Snack / bakery", "Snack / boulangerie"), restaurant = L("Restaurant", "Restaurant");
  const cinema = L("Cinema", "Cinéma"), museum = L("Museum", "Musée"), concert = L("Concert / show", "Concert / spectacle"), sport = L("Sport", "Sport");
  for (let back = 560; back > 0; back -= 1) {
    const day = d(-back);
    const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5 && rand() < 0.16) {
      if (rand() < 0.6) everyday(day, "dining", L("Coffee", "Café"), cafe, ME, between(1.5, 4.5));
      else everyday(day, "dining", pick([L("Sandwich at noon", "Sandwich du midi"), L("Afternoon snack", "Goûter")]), snack, pick([ME, ME, KIDS]), between(3.5, 11));
    }
    if (wd === 5 && rand() < 0.15) everyday(day, "dining", L("Drinks with friends", "Verre entre amis"), L("Bar", "Bar"), ME, between(8, 22));
    if (wd === 6 && rand() < 0.3) everyday(day, "dining", pick([L("Italian restaurant", "Restaurant italien"), L("Brasserie", "Brasserie"), L("Sushi", "Sushis")]), restaurant, COUPLE, between(32, 68));
    if (wd === 0 && rand() < 0.15) everyday(day, "dining", L("Pizza delivered", "Pizza livrée"), L("Delivery", "Livraison"), COUPLE, between(18, 34));
    if (wd === 3 && rand() < 0.1) everyday(day, "dining", L("Burgers", "Burgers"), L("Fast food", "Fast-food"), KIDS, between(12, 24));
    if (back % 31 === 4) everyday(day, "leisure", L("Cinema tickets", "Places de cinéma"), cinema, pick([COUPLE, KIDS]), between(14, 31));
    if (back % 61 === 10) everyday(day, "leisure", L("Exhibition", "Exposition"), museum, pick([COUPLE, KIDS]), between(12, 34));
    if (back % 97 === 20) everyday(day, "leisure", pick([L("Concert", "Concert"), L("Theatre", "Théâtre")]), concert, COUPLE, between(42, 96));
    if (back % 59 === 30) everyday(day, "leisure", pick([L("Climbing session", "Séance d'escalade"), L("Football match", "Match de foot")]), sport, pick([ME, KIDS]), between(11, 38));
    if (back % 83 === 40) everyday(day, "leisure", pick([L("Zoo", "Zoo"), L("Board game", "Jeu de société")]), pick([L("Park / outing", "Parc / sortie"), L("Games", "Jeux")]), KIDS, between(16, 58));
  }
  // Some of them today, so that the live view and the budgets of the month have something to show on the first of the month too.
  everyday(d(0), "dining", L("Coffee before work", "Café avant le travail"), cafe, ME, 2.6);
  everyday(d(0), "dining", L("Lunch with a friend", "Déjeuner avec une amie"), restaurant, ME, 24.5);
  everyday(d(0), "dining", L("Crêpes", "Crêpes"), snack, KIDS, 9.8);
  everyday(d(0), "leisure", L("Cinema, two tickets", "Cinéma, deux places"), cinema, COUPLE, 23.8);
  everyday(d(0), "leisure", L("Swimming pool, 10 entries", "Piscine, 10 entrées"), sport, ME, 32);

  // Last summer's holiday: a trip over a week with a budget of its own.
  const holiday = L("Summer holidays", "Vacances d'été");
  for (const [off, label, sub, euros] of [
    [-250, L("Train tickets", "Billets de train"), L("Transport", "Transport"), 212], [-249, L("Rented apartment", "Location d'appartement"), L("Accommodation", "Hébergement"), 640],
    [-248, L("Restaurant", "Restaurant"), L("Meals on site", "Restauration sur place"), 58.5], [-246, L("Museum", "Musée"), L("Leisure", "Loisirs"), 36], [-245, L("Groceries on site", "Courses sur place"), L("Meals on site", "Restauration sur place"), 74.3],
    [-243, L("Boat trip", "Sortie en bateau"), L("Leisure", "Loisirs"), 90], [-242, L("Train tickets, return", "Billets de train, retour"), L("Transport", "Transport"), 212],
  ] as const) claims.push(create({ date: d(off), label, category: "travel", subcategory: sub, project: holiday, beneficiary: L("Whole family", "Toute la famille"), amount: euros, lines: [] }));

  // A dinner and a concert of the holiday, in their own families: the budget of the trip counts them all the same.
  everyday(d(-247), "dining", L("Dinner at the harbour", "Dîner sur le port"), restaurant, L("Whole family", "Toute la famille"), 62, holiday);
  everyday(d(-244), "leisure", L("Open-air concert", "Concert en plein air"), concert, L("Whole family", "Toute la famille"), 30, holiday);

  // Spread the "For" field so the by-person breakdown has something to show.
  const WHOLE = L("Whole family", "Toute la famille");
  for (const c of claims) {
    if (c.beneficiary) continue;
    if (c.category === "groceries" || c.category === "purchase") c.beneficiary = WHOLE;
    else if (c.practitioner === "Dr Leroy" || c.category === "item_return") c.beneficiary = "Léa";
    else if (c.category === "gp" || c.category === "specialist") c.beneficiary = L("Me", "Moi");
  }

  claims.sort((a, b) => b.date.localeCompare(a.date));
  // Budgets: one over its limit, one close to it, the others on track.
  const mkBudget = (kind: Budget["kind"], scope: string, euros: number): Budget => ({ id: A.newId(), kind, scope, amount: toCents(euros), mod: at(d(-30)) });
  const budgets: Budget[] = [
    mkBudget("monthly", "groceries", 150),
    mkBudget("monthly", "family", 300),
    mkBudget("monthly", "all", 2500),
    mkBudget("project", L("Conference trip", "Congrès"), 160),
    mkBudget("project", L("Home office", "Bureau à la maison"), 400),
    mkBudget("project", L("Summer holidays", "Vacances d'été"), 1500),
    mkBudget("monthly", "health", 120),
    mkBudget("monthly", "shopping", 200),
  ];
  // Recurring expenses, already recorded up to today (the app does the same for real ones every day).
  const mkRecurring = (r: Pick<Recurring, "label" | "category" | "amount" | "frequency" | "start"> & Partial<Recurring>): Recurring => ({
    id: A.newId(), subcategory: "", beneficiary: "", project: "", end: "", from: r.start, paused: false, mod: at(d(-90)), ...r,
  });
  const recurring: Recurring[] = [
    mkRecurring({ label: L("Health insurance premium", "Cotisation mutuelle"), category: "insurance", amount: toCents(48.5), frequency: "monthly", start: d(-400), beneficiary: L("Whole family", "Toute la famille") }),
    mkRecurring({ label: L("Streaming subscription", "Abonnement streaming"), category: "other", amount: toCents(13.99), frequency: "monthly", start: d(-380), subcategory: L("Subscriptions", "Abonnements") }),
    mkRecurring({ label: L("Gym", "Salle de sport"), category: "family", amount: toCents(29), frequency: "monthly", start: d(-200), end: d(-120), subcategory: L("Sport", "Sport") }),
    mkRecurring({ label: L("Car insurance", "Assurance auto"), category: "other", amount: toCents(412), frequency: "yearly", start: d(-30), subcategory: L("Insurance", "Assurances") }),
    mkRecurring({ label: L("Vegetable box", "Panier de légumes"), category: "groceries", amount: toCents(18.5), frequency: "weekly", start: d(-120), subcategory: L("Food", "Alimentation"), beneficiary: L("Whole family", "Toute la famille") }),
    mkRecurring({ label: L("Water bill", "Facture d'eau"), category: "other", amount: toCents(74), frequency: "quarterly", start: d(-280), subcategory: L("Bills", "Factures") }),
    mkRecurring({ label: L("Cinema pass", "Abonnement cinéma"), category: "leisure", amount: toCents(18.9), frequency: "monthly", start: d(-130), subcategory: cinema, beneficiary: ME }),
    mkRecurring({ label: L("Magazine", "Magazine"), category: "other", amount: toCents(9), frequency: "monthly", start: d(-60), paused: true, subcategory: L("Subscriptions", "Abonnements") }),
  ];
  const doc = generateDue({ version: 3, claims, budgets, recurring, deleted: {} }, today, at(today, 8));
  doc.claims.sort((a, b) => b.date.localeCompare(a.date));
  // How much was spent since the first of the month depends on the day: these two limits follow it, one passed, one nearly reached.
  const spent = (scope: "dining" | "leisure") => budgetStatus(mkBudget("monthly", scope, 1), doc.claims, today).spent / 100;
  doc.budgets!.push(
    mkBudget("monthly", "dining", Math.floor(spent("dining") / 1.1 / 5) * 5),
    mkBudget("monthly", "leisure", Math.ceil(spent("leisure") / 0.95 / 5) * 5),
  );
  return doc;
}
