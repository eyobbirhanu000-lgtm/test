import { Request,Response } from "express"
import { users } from "../db/schema";
import { db } from "../db";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";

const generateToken=(userId:string)=>{
    const secret = process.env.JWT_SECRET;

    if (!secret) {
        throw new Error("JWT_SECRET is not configured");
    }

    return jwt.sign({userId},secret,{expiresIn:"15d"})
}

export const register=async (req:Request,res:Response)=>{
    try {

        const {email,username,password}=req.body;
        console.log("register controller called",email,username,password);

        if(!email || !username || !password){
            return res.status(400).json({
                message:"All fields are required"
            })
        }

        if(password.length<6){
            return res.status(400).json({
                message:"Password must be at least 6 characters"
            })
        }

        const existingUserEmail = await db.select().from(users).where(eq(users.email,email)).execute();

        if(existingUserEmail.length>0){
            return res.status(400).json({
                message:"User already exists with this email"
            })
        }

        const existingUserUsername = await db.select().from(users).where(eq(users.username,username)).execute();

        if(existingUserUsername.length>0){
            return res.status(400).json({
                message:"User already exists with this username"
            })
        }
        const saltRounds = 10;
        const hashedPassword = await bcrypt.hash(password, saltRounds);
        const newUser = await db.insert(users).values({
            email,
            username,
            password: hashedPassword
        }).returning().execute();

        const token = generateToken(newUser[0].id);

        res.status(201).json({
            message:"User registered successfully",
            user:{
                id:newUser[0].id,
                email:newUser[0].email,
                username:newUser[0].username,
                createdAt:newUser[0].createdAt,
                updatedAt:newUser[0].updatedAt
            },
            token
        })
        
    } catch (error) {
        console.log("error on register controller",error);
        res.status(500).json({
            message:"Internal server error"
        })
    }
}


export const login=async (req:Request,res:Response)=>{
    try {
        const {email,password}=req.body;

        if(!email || !password){
            return res.status(400).json({
                message:"All fields are required"
            })
        }

        const user = await db.select().from(users).where(eq(users.email,email)).execute();

        if(user.length===0){
            return res.status(400).json({
                message:"User does not exist with this email"
            })
        }

        const isMatch = await bcrypt.compare(password, user[0].password);

        if(!isMatch){
            return res.status(400).json({
                message:"Invalid credentials"
            })
        }

        const token = generateToken(user[0].id);

        res.status(200).json({
            message:"User logged in successfully",
            user:{
                id:user[0].id,
                email:user[0].email,
                username:user[0].username,
                createdAt:user[0].createdAt,
                updatedAt:user[0].updatedAt
            },
            token
        })

    } catch (error) {
        console.log("error on login controller",error);
        res.status(500).json({
            message:"Internal server error"
        })
    }
}
export const getMe = async (req: Request, res: Response) => {
   try{

       return res.status(200).json({
         user: req.user,
       });
   }catch(error){
        console.log("error in get me controller");
        res.status(500).json({message:"Internal server error"})
   }
};
