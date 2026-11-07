import express, { Express, Request, Response } from 'express';
import 'dotenv/config';
import cors from "cors";


import authRouter from './routes/auth.route';
import accountsRouter from './routes/accounts.route';
import categoriesRouter from './routes/categories.route';
import transactionsRouter from './routes/transaction.route';
import subscriptionsRouter from './routes/subscriptions.route';
import analyticsRoutes from "./routes/analytics.routes";
import { connectMongoDB } from './db/dbConfig';


const app: Express = express();
const PORT = process.env.PORT || 4000;



app.use(cors());
app.use(express.json());




app.use("/api/v1/auth",authRouter);
app.use("/api/v1/accounts",accountsRouter);
app.use("/api/v1/categories",categoriesRouter);
app.use("/api/v1/transactions",transactionsRouter);
app.use("/api/v1/subscriptions",subscriptionsRouter);
app.use("/api/v1/analytics", analyticsRoutes);

app.get('/', (req: Request, res: Response) => {
  res.send('Hello from TypeScript Express Server!');
});

app.listen(Number(PORT),"0.0.0.0", () => {
  connectMongoDB()
  console.log(`[server]: Server is running at http://localhost:${PORT}`);
});
