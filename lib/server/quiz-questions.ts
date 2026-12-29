export interface QuizQuestion {
  id: string;
  text: string;
  options: [string, string, string, string];
  answer: number;
  explanation: string;
}

export const QUIZ_QUESTIONS: QuizQuestion[] = [
  { id: "saffron", text: "Which spice is hand-picked from a crocus flower?", options: ["Saffron", "Turmeric", "Cardamom", "Star anise"], answer: 0, explanation: "Saffron threads are the dried stigmas of the saffron crocus." },
  { id: "turmeric", text: "What gives many Indian curries their golden colour?", options: ["Paprika", "Turmeric", "Tamarind", "Fenugreek"], answer: 1, explanation: "Turmeric gets its strong yellow from a compound called curcumin." },
  { id: "paneer", text: "How is paneer usually made?", options: ["By ageing cream", "By fermenting rice", "By curdling hot milk", "By churning butter"], answer: 2, explanation: "Lemon juice or vinegar curdles hot milk. The curds are drained and pressed." },
  { id: "tandoor", text: "What is a tandoor?", options: ["A flat griddle", "A spice grinder", "A copper pot", "A clay oven"], answer: 3, explanation: "A tandoor is a deep clay oven that cooks breads and kebabs at very high heat." },
  { id: "litti", text: "Which filling is traditional in Bihar’s litti?", options: ["Sattu", "Coconut", "Paneer", "Minced lamb"], answer: 0, explanation: "Sattu is flour made from roasted gram, mixed with spices for litti." },
  { id: "basmati", text: "What does aged basmati rice do well in a biryani?", options: ["Turns sticky", "Stays long and separate", "Melts into the gravy", "Turns red"], answer: 1, explanation: "Ageing dries the grain, so it lengthens and stays separate when cooked." },
  { id: "ghee", text: "Ghee is a form of which ingredient?", options: ["Yoghurt", "Coconut oil", "Butter", "Cream cheese"], answer: 2, explanation: "Ghee is butter simmered until the water leaves and the milk solids are strained out." },
  { id: "hing", text: "Which seasoning is also called hing?", options: ["Nigella", "Dried mango", "Black salt", "Asafoetida"], answer: 3, explanation: "Hing is asafoetida, a resin used in tiny amounts, often with lentils." },
  { id: "dum", text: "What does cooking “dum” mean?", options: ["Slowly, in a sealed pot", "Quickly, over a flame", "In deep oil", "Without any salt"], answer: 0, explanation: "The pot is sealed so the food cooks gently in its own steam." },
  { id: "raita", text: "What is the base of a raita?", options: ["Tomato", "Yoghurt", "Lentils", "Tamarind"], answer: 1, explanation: "Raita is seasoned yoghurt, often with cucumber, boondi or onion." },
  { id: "amchur", text: "Amchur powder adds sourness. What is it made from?", options: ["Lemon peel", "Tamarind", "Unripe mango", "Pomegranate"], answer: 2, explanation: "Amchur is dried, unripe green mango ground to a powder." },
  { id: "cardamom", text: "Which spice is known as the queen of spices?", options: ["Cumin", "Clove", "Black pepper", "Cardamom"], answer: 3, explanation: "Green cardamom is called the queen of spices. Black pepper is called the king." },
];
