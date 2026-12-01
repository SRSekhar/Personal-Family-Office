/**
 * Real NSE file excerpts used as fixtures.
 *
 * Captured 2026-11-30 from the live NSE archive files:
 * - Bhavcopy: https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_27112026.csv
 *   and .../sec_bhavdata_full_26112026.csv
 * - Securities list: https://archives.nseindia.com/content/equities/EQUITY_L.csv
 *
 * These are real published rows (RELIANCE, INFY, TCS, plus one BE
 * row with `-` delivery fields). They are test fixtures, not live
 * market data: nothing in the tests fetches the network, and the
 * values are frozen excerpts — the live files may change if NSE
 * republishes them. Cross-check: each 27-Nov PREV_CLOSE equals the
 * 26-Nov CLOSE for the same symbol.
 */
export const NSE_BHAVCOPY_HEADER =
    'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER';

export const NSE_BHAVCOPY_2026_11_27 = [
    NSE_BHAVCOPY_HEADER,
    'RELIANCE, EQ, 27-Nov-2026, 1396.20, 1393.80, 1398.00, 1373.10, 1382.60, 1382.60, 1382.12, 12173225, 168248.40, 249818, 6663541, 54.74',
    'INFY, EQ, 27-Nov-2026, 1183.00, 1179.00, 1179.00, 1151.30, 1151.30, 1151.30, 1158.19, 10015114, 115994.15, 132855, 5891906, 58.83',
    'TCS, EQ, 27-Nov-2026, 2640.30, 2629.90, 2629.90, 2563.10, 2572.50, 2572.50, 2583.10, 3272501, 84532.13, 134117, 1309400, 40.01',
    '21STCENMGM, BE, 27-Nov-2026, 48.20, 46.00, 50.40, 46.00, 50.10, 49.44, 47.26, 2405, 1.14, 43, -, -',
].join('\n');

export const NSE_BHAVCOPY_2026_11_26 = [
    NSE_BHAVCOPY_HEADER,
    'RELIANCE, EQ, 26-Nov-2026, 1373.90, 1371.10, 1401.70, 1361.80, 1396.20, 1396.20, 1382.70, 20028816, 276937.64, 272674, 9435244, 47.11',
    'INFY, EQ, 26-Nov-2026, 1130.00, 1151.00, 1185.00, 1148.30, 1183.00, 1183.00, 1165.78, 16676971, 194416.22, 247692, 9109014, 54.62',
].join('\n');

export const NSE_EQUITY_LIST_EXCERPT = [
    'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
    'RELIANCE,Reliance Industries Limited,EQ,29-NOV-1995,10,1,INE002A01018,10',
    'INFY,Infosys Limited,EQ,08-FEB-1995,5,1,INE009A01021,5',
    'TCS,Tata Consultancy Services Limited,EQ,25-AUG-2004,1,1,INE467B01029,1',
    '21STCENMGM,21st Century Management Services Limited,BE,03-MAY-1995,10,1,INE253B01015,10',
].join('\n');
