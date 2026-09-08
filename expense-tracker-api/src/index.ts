import express, { Express, Request, Response } from 'express';
import 'dotenv/config';
import authRouter from './routes/auth.route';
import accountsRouter from './routes/accounts.route';


const app: Express = express();
const PORT = process.env.PORT || 4000;



app.use(express.json());


app.use("/api/v1/auth",authRouter);
app.use("/api/v1/accounts",accountsRouter);

app.get('/', (req: Request, res: Response) => {
  res.send('Hello from TypeScript Express Server!');
});

app.listen(PORT, () => {
  console.log(`[server]: Server is running at http://localhost:${PORT}`);
});
