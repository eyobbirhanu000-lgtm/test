import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { db } from "../db";
import { users } from "../db/schema";
import { eq } from "drizzle-orm";

type AuthUser = Omit<typeof users.$inferSelect, "password">;

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const protectRoute = async (req: Request, res: Response, next: NextFunction) => {


  try {

    
    const token = req.header("Authorization")?.replace("Bearer ", "");

    if (!token) {
      return res.status(401).json({
        message: "No token provided, access denied",
      });
    }

    const secret = process.env.JWT_SECRET;

    if (!secret) {
      throw new Error("JWT_SECRET is not configured");
    }

    const decoded = jwt.verify(token, secret) as { userId: string };
    const user = await db.select().from(users).where(eq(users.id, decoded.userId)).execute();

    if (user.length === 0) {
      return res.status(401).json({
        message: "User not found, access denied",
      });
    }

    const authUser: AuthUser = {
      id: user[0].id,
      email: user[0].email,
      username: user[0].username,
      createdAt: user[0].createdAt,
      updatedAt: user[0].updatedAt,
    };

    req.user = authUser;
    next();
  } catch (error) {
    return res.status(401).json({
      message: "Invalid token, access denied",
    });
  }
};