// src/models/external-transaction.model.ts
import mongoose, { Schema } from "mongoose";

const externalTransactionSchema = new Schema(
  {
    userId: {
      type: String,
      required: true,
      index: true,
    },

    rawMessage: {
      type: String,
      required: true,
    },

    parsedData: {
      type: Schema.Types.Mixed,
      default: {},
    },   

  
  },
  {
    timestamps: true,
    collection: "external_transactions",
  }
);

export const ExternalTransaction =
  mongoose.models.ExternalTransaction ||
  mongoose.model("ExternalTransaction", externalTransactionSchema);