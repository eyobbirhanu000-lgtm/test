// src/config/mongodb.ts
import mongoose from "mongoose";
import dns from "node:dns";

dns.setServers(["8.8.8.8", "8.8.4.4"]);

export const connectMongoDB = async (): Promise<void> => {
  const mongoUri = process.env.MONGO_DB_URI2;

  if (!mongoUri) {
    throw new Error("MONGO_DB_URI is missing from environment variables");
  }

  try {
    await mongoose.connect(mongoUri);
    console.log("MongoDB connected successfully");
  } catch (error) {
    console.error("MongoDB connection failed");
    throw error;
  }
};