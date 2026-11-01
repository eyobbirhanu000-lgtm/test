import { Request, Response } from "express";
import { db } from "../db";
import { categories } from "../db/schema";
import { and, eq, isNull, or } from "drizzle-orm";


export const createCategory = async (req: Request, res: Response) => {
  try {
    const { name,description ,type} = req.body;
    const userId = req.user?.id;


    // Validate input
    if (!name) {
      return res.status(400).json({ message: 'Category name is required' });
    }
    // Create the category in the database
    const existingCategory = await db.select().from(categories).where(eq(categories.name,name));

    if(existingCategory.length > 0){
      return res.status(400).json({message:"This category already created"})
    }
    const newCategory = await db.insert(categories).values({
      name,
      userId,
      description,
      type
    }).returning();

   
    res.status(201).json(newCategory);
  } catch (error) {
    console.error('Error creating category:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export const getCategories = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    console.log("hi")
    if (typeof userId !== "string") {
      return res.status(400).json({
        message: "Invalid user",
      });
    }
    const userCategories = await db
      .select()
      .from(categories)
      .where(
        or(
          eq(categories.isDefault,false),
          eq(categories.userId, userId)
        )
    );
    if (!userCategories || userCategories.length === 0) {
      return res.status(404).json({ message: 'No categories found for this user' });
    }
    res.status(200).json(userCategories);
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export const deleteCategory = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.user?.id;
    if (typeof userId !== "string") {
      return res.status(400).json({
        message: "Invalid user",
      });
    }
    if (typeof id !== "string") {
      return res.status(400).json({
        message: "Invalid category ID",
      });
    }
    await db.delete(categories).where(and(eq(categories.id, id), eq(categories.userId, userId)));
    res.status(200).json({ message: 'Category deleted successfully' });
  } catch (error) {
    console.error('Error deleting category:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
}