// 示範用的虛構專利清單（國別碼 ZZ 不存在，不對應任何真實專利），讓沒有 EPO 金鑰時也能試白板操作
import { csv } from './model';

export const SAMPLE_SOURCE = '示範資料（虛構，非真實專利）';

const rows: string[][] = [
  ['ZZ0000001A1', 'Method for treating organic waste', '添加多孔導電碳材料改善高氮有機廢棄物厭氧醱酵穩定性及甲烷產量的方法', 'Alpha Bioenergy', 'A method in which a porous conductive carbon material is added to an anaerobic digester treating high-nitrogen organic waste to improve process stability and methane yield.', '2023-04-12', 'C02F11/04'],
  ['ZZ0000002A1', 'Biochar preparation from agricultural residues', '以農業殘餘物熱裂解製備生物炭的方法', 'Beta Materials', 'Agricultural residues are pyrolysed at 450–650 °C to obtain biochar with a high specific surface area for use as a soil amendment or adsorbent.', '2022-09-30', 'C10B53/02'],
  ['ZZ0000003A1', 'Microbial consortium and process', '富集功能菌群以提升產甲烷速率的方法', 'Gamma Bio', 'A functional microbial consortium enriched for direct interspecies electron transfer is inoculated into an anaerobic reactor to increase the methane production rate.', '2023-11-02', 'C12P5/02'],
  ['ZZ0000004A1', 'Composting apparatus', '農業廢棄物好氧堆肥裝置', 'Delta Agri', 'An aerobic composting apparatus with forced aeration and turning for agricultural waste.', '2021-06-18', 'C05F17/00'],
  ['ZZ0000005A1', 'Early warning method for digester inhibition', '以軟感測模型預警高氮厭氧醱酵氨抑制的方法', 'Alpha Bioenergy', 'A soft-sensor model estimates volatile fatty acids and free ammonia from online pH, gas flow and conductivity to warn operators of inhibition in high-nitrogen digesters.', '2024-02-08', 'G05B13/04'],
  ['ZZ0000006A1', 'Dry anaerobic digestion system', '具半連續進出料的乾式厭氧醱酵系統', 'Epsilon Engineering', 'A dry anaerobic digestion system with semi-continuous feeding and discharge of high-solids organic sludge.', '2022-12-01', 'C12M1/107'],
  ['ZZ0000007A1', 'Activated carbon from coconut shell', '椰殼活性碳之製備及其吸附氨氮用途', 'Beta Materials', 'Coconut shell activated carbon is prepared by steam activation and used to adsorb ammonium nitrogen from wastewater.', '2021-03-22', 'C01B32/336'],
  ['ZZ0000008A1', 'Electrode-assisted anaerobic digestion', '以外加電極及電位控制促進厭氧消化的方法', 'Zeta Electrochem', 'An anaerobic digestion reactor with an embedded electrode pair and controlled potential to enhance electron transfer and methane production.', '2023-07-19', 'C02F3/28'],
  ['ZZ0000009A1', 'Food waste pretreatment', '廚餘前處理以提升共消化效率', 'Eta Environmental', 'Food waste is crushed and thermally hydrolysed before co-digestion with livestock manure to improve biogas yield.', '2022-05-11', 'C02F11/18'],
  ['ZZ0000010A1', 'Feed additive for livestock', '降低畜牧排放的飼料添加劑', 'Theta Feed', 'A feed additive that reduces enteric methane emissions of ruminants.', '2023-01-27', 'A23K20/10'],
  ['ZZ0000011A1', 'Control of biogas plant', '以機器學習控制沼氣廠進料的方法', 'Iota Digital', 'A machine-learning controller adjusts the feeding rate of a biogas plant based on predicted gas production and process stability.', '2024-05-30', 'G05B13/02'],
  ['ZZ0000012A1', 'Sludge dewatering agent', '污泥脫水劑組成物', 'Kappa Chemicals', 'A polymer composition for dewatering municipal sludge.', '2021-10-05', 'C02F11/14'],
];

export const sampleCsv = () => csv([
  ['Publication', 'Title', 'Reviewed title', 'Applicant', 'Abstract', 'Publication date', 'IPC'],
  ...rows,
]);
