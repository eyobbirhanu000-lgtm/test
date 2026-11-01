
import {isNull } from "drizzle-orm";
import { db } from "../db";
import { categories } from "../db/schema";

const defaultCategories = [
  // Expenses
  {
    name: "Food",
    description: "Food, groceries, and dining",
    type: "EXPENSE" 
  },
  {
    name: "Transport",
    description: "Transportation, fuel, and public transit",
    type: "EXPENSE" 
  },
  {
    name: "Housing",
    description: "Rent and housing expenses",
    type: "EXPENSE" 
  },
  {
    name: "Bills",
    description: "Utilities, electricity, water, and internet",
    type: "EXPENSE" 
  },
  {
    name: "Shopping",
    description: "Clothing and personal purchases",
    type: "EXPENSE" 
  },
  {
    name: "Health",
    description: "Medical expenses and healthcare",
    type: "EXPENSE" 
  },
  {
    name: "Education",
    description: "School, courses, and educational expenses",
    type: "EXPENSE" 
  },
  {
    name: "Entertainment",
    description: "Movies, games, and leisure activities",
    type: "EXPENSE" 
  },
  {
    name: "Family",
    description: "Family support and household needs",
    type: "EXPENSE" 
  },
  {
    name: "Personal Care",
    description: "Personal hygiene and grooming",
    type: "EXPENSE" 
  },
  {
    name: "Travel",
    description: "Trips, hotels, and vacations",
    type: "EXPENSE" 
  },
  {
    name: "Gifts",
    description: "Gifts and donations",
    type: "EXPENSE" 
  },

  // Income
  {
    name: "Salary",
    description: "Employment income and wages",
    type: "INCOME" 
  },
  {
    name: "Freelance",
    description: "Freelance and contract earnings",
    type: "INCOME" 
  },
  {
    name: "Business",
    description: "Business income and profits",
    type: "INCOME" 
  },
  {
    name: "Investment",
    description: "Investment returns and dividends",
    type: "INCOME" 
  },
  {
    name: "Gift Received",
    description: "Money received as a gift",
    type: "INCOME" 
  },
  
] as const;

async function seedCategories() {
  try {
    console.log("Seeding default categories...");

    const existingCategories = await db
      .select({ name: categories.name })
      .from(categories)
      .where(isNull(categories.userId));

    const existingNames = new Set(
      existingCategories.map((category) =>
        category.name.trim().toLowerCase()
      )
    );

    const categoriesToInsert = defaultCategories
      .filter(
        (category) =>
          !existingNames.has(category.name.toLowerCase())
      )
      .map((category) => ({
        ...category,
        userId: null,
      }));

    if (categoriesToInsert.length === 0) {
      console.log("All default categories already exist.");
      return;
    }

    await db.insert(categories).values(categoriesToInsert);

    console.log(
      `Successfully inserted ${categoriesToInsert.length} default categories.`
    );
  } catch (error) {
    console.error("Error seeding default categories:", error);
    process.exitCode = 1;
  } finally {
    // Close the database connection here if your
    // database driver requires explicit cleanup.
  }
}

seedCategories();
