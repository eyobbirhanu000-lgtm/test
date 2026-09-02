import express, { Express, Request, Response } from 'express';
import { ENV } from './config/env';
import authRouter from './routes/auth.route';


const app: Express = express();
const PORT = ENV.PORT || 4000;



app.use(express.json());


app.use("/api/v1/auth",authRouter);

app.get('/', (req: Request, res: Response) => {
  res.send('Hello from TypeScript Express Server!');
});

app.listen(PORT, () => {
  console.log(`[server]: Server is running at http://localhost:${PORT}`);
});
