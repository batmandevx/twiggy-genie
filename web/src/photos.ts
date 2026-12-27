/**
 * One real photo per dish in the dataset, from Wikimedia Commons: [path, photographer, licence].
 * Each was picked by eye and its title checked, so no "egg biryani" that is really shrimp. Credits are shown at /photos.
 */
export const PHOTOS: Record<string, [path: string, by: string, licence: string]> = {
  "Mysore Masala Dosa": ["e/e3/Mysore_masala_dosa_%282912728481%29.jpg", "Mike Linksvayer", "CC0"],
  "Chettinad Chicken": ["d/d6/Chicken_Chettinadu_-_Calcutta_16_2026-07-11.jpg", "Andy Li", "CC0"],
  "Rava Upma": ["0/09/Upma_South_India.JPG", "Intodustin", "CC BY-SA 4.0"],
  "Idli Sambar": ["a/a6/Idli_Sambar_Food_by_Ms_Ujwala_Kasambe_DSCN9744_%282%29.jpg", "Dr. Raju Kasambe", "CC BY-SA 4.0"],
  "Medu Vada": ["0/0c/Medu_Vadas.JPG", "Mdsmds0", "CC BY-SA 4.0"],
  "Masala Dosa": ["2/2e/Masala_Dosa_in_Banana_Leaf_with_Chutney.jpg", "ideowl", "CC BY 2.0"],
  "Lemon Rice": ["4/40/Lemon_Rice_-_Perfect_use_of_Left_over_rice.JPG", "Zeel Patel", "CC BY-SA 4.0"],
  "Veg Manchurian": ["7/73/Vegetable_Manchurian_-_NUJS_-_Kolkata_20170806133419.jpg", "Biswarup Ganguly", "CC BY 3.0"],
  "Kung Pao Chicken": ["c/c2/Kung-pao-shanghai.jpg", "Steven G. Johnson", "CC BY-SA 3.0"],
  "Chilli Paneer": ["b/bb/Paneer_Chilli%2C_Bengaluru_%282026%29_02.jpg", "Gpkp", "CC BY-SA 4.0"],
  "Schezwan Fried Rice": ["6/69/Veg_Triple_Schezwan_Fried_Rice_Vishwanand_2026-01-28.jpg", "Sakurakat", "CC0"],
  "Egg Fried Rice": ["6/65/Chinese_egg_fried_rice.jpg", "Euniceyeoh07", "CC BY-SA 4.0"],
  "Veg Hakka Noodles": ["a/a9/Hakka_Noodles_Veg.jpg", "Farhana Sayyed", "CC BY-SA 4.0"],
  "Paneer Biryani": ["c/cc/Paneer_Biriyani_02.jpg", "Vis M", "CC BY-SA 4.0"],
  "Egg Biryani": ["3/3a/Egg_biryani.JPG", "Nirav bulsara", "CC BY-SA 4.0"],
  "Veg Dum Biryani": ["0/0c/Mixed_vegetable_biryani_%28side%29.JPG", "Daniele Pugliesi", "CC BY-SA 3.0"],
  "Mutton Biryani": ["8/88/Mutton_Biryani..JPG", "Miansari66", "CC0"],
  "Hyderabadi Chicken Biryani": ["c/c0/Chicken_Hyderabadi_Biryani.JPG", "Dheerajk88", "CC BY-SA 4.0"],
  "Pav Bhaji": ["0/06/Pav_Bhaji_at_Home.JPG", "Nundhaa", "CC BY-SA 4.0"],
  "Vada Pav": ["4/46/Vada_Paav.jpg", "Yakshitha", "CC BY-SA 4.0"],
  "Pani Puri": ["5/5c/Crispy_Pani_Puri.jpg", "Teena Sometimes", "CC BY-SA 4.0"],
  "Dabeli": ["6/62/Daabeli.JPG", "Kanikatwl", "CC BY-SA 4.0"],
  "Bhel Puri": ["2/20/Indian_cuisine-Chaat-Bhelpuri-03.jpg", "stu_spivack", "CC BY-SA 2.0"],
  "Chicken Kathi Roll": ["a/a8/Chicken-kathi-roll-recipe.jpg", "Vivekpat30", "CC BY-SA 4.0"],
  "Sprouts Chaat": ["c/cd/Sprouts_Salad_with_Corn.JPG", "Kumawat10", "CC BY-SA 4.0"],
  "Paneer Tikka Salad": ["c/c2/Paneer_Tikka_Masala.jpg", "Rohitvalecha", "CC BY-SA 4.0"],
  "Millet Khichdi": ["0/09/%E0%A6%AD%E0%A7%81%E0%A6%A8%E0%A6%BE_%E0%A6%96%E0%A6%BF%E0%A6%9A%E0%A7%81%E0%A6%A1%E0%A6%BC%E0%A6%BF_1.jpg", "Dolon Prova", "CC BY-SA 4.0"],
  "Grilled Chicken Bowl": ["a/ac/Grilled_Chicken_Fattoush_Salad.jpg", "TheCulinaryGeek", "CC BY 2.0"],
  "Quinoa Salad": ["d/dc/Quinoa_Salad_%285045982815%29.jpg", "Geoff Peters", "CC BY 2.0"],
  "Rasmalai": ["4/45/Rasa_malai.jpg", "Subhransuphotography", "CC BY-SA 4.0"],
  "Fruit Custard": ["9/9a/Fruit_Custard_at_home.jpg", "Nive Selvaraju", "CC BY-SA 4.0"],
  "Peanut Chikki": ["6/6c/Peanut_Chikki.JPG", "Zeel Patel", "CC BY-SA 4.0"],
  "Gulab Jamun": ["c/c4/Gulab_jamun_%28Gibraltar%2C_November_2020%29.jpg", "Cabeza2000", "CC BY-SA 4.0"],
  "Chocolate Brownie": ["4/48/Chocolate_Brownie_Decorated.jpg", "Miansari66", "CC0"],
  "Jeera Rice": ["3/3c/Jeera_Rice_Recipe_-_A_Main_Course_Recipe_From_Indian_Cuisine_By_Sonia_Goyal.jpg", "Sonia Goyal Jaipur", "CC BY-SA 2.0"],
  "Chole Bhature": ["f/f0/Chole_Bhature_3.jpg", "Gannu03", "CC BY-SA 4.0"],
  "Dal Makhani": ["3/3e/Dal_Makhani..JPG", "Miansari66", "CC0"],
  "Aloo Paratha": ["e/eb/%22Amazing_Aloo_Paratha_and_Lovely_Lassi%22.jpg", "Mahi Tatavarty", "CC BY-SA 4.0"],
  "Rogan Josh": ["e/ee/Rogan_Josh.JPG", "Miansari66", "CC0"],
  "Butter Chicken": ["3/3c/Chicken_makhani.jpg", "stu_spivack", "CC BY-SA 2.0"],
  "Paneer Butter Masala": ["1/17/Paneer_Butter_Masala_4.jpg", "Gannu03", "CC BY-SA 4.0"],
  "Kadai Paneer": ["7/79/Kadai_Paneer_the_Indian_recipe.jpg", "CHAO 777", "CC BY-SA 4.0"],
  "Veg Thali": ["c/c5/Vegetarian_Thali_4.jpg", "Ganesh Mohan T", "CC BY-SA 4.0"],
  "Fish Fry": ["6/6f/Fried_fish_Assam_India.jpg", "Nayan j Nath", "CC BY-SA 4.0"],
  "Crab Masala": ["9/93/Crab_Masala%2C_Inani_Beach_Cafe_%28201551%29.jpg", "Moheen Reeyad", "CC BY-SA 4.0"],
  "Prawn Curry": ["d/db/Prawn_and_okra_curry.jpg", "DreamyFlutura11", "CC BY-SA 4.0"],
};
const names = Object.keys(PHOTOS).sort((a, b) => b.length - a.length); // "Mysore Masala Dosa" before "Masala Dosa"
/** A photo for each kind of dish, for sentences like "something light" that name no dish. */
const TYPICAL: Record<string, string> = { dosa: 'Masala Dosa', idli: 'Idli Sambar', vada: 'Medu Vada', sweet: 'Gulab Jamun', noodles: 'Veg Hakka Noodles', rice: 'Quinoa Salad', chaat: 'Pani Puri', bread: 'Aloo Paratha', curry: 'Kadai Paneer' };

/** Commons serves fixed widths: 250, 500 and 960 pixels are among them. */
export function photo(text: string, kind: string, width: 250 | 500 | 960): string {
  const t = text.toLowerCase();
  const path = PHOTOS[names.find((n) => t.includes(n.toLowerCase())) ?? TYPICAL[kind] ?? 'Kadai Paneer']![0];
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/${width}px-${path.split('/')[2]}`;
}
export const filePage = (path: string) => `https://commons.wikimedia.org/wiki/File:${path.split('/')[2]}`;
export const licencePage = (l: string) => (l === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/' : `https://creativecommons.org/licenses/${l.slice(3, -4).toLowerCase()}/${l.slice(-3)}/`);
