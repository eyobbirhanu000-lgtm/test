import { Request,Response } from "express"

export const register=(req:Request,res:Response)=>{
    try {
        res.status(200).json({
            message:"User registered successfully"
        })
        
    } catch (error) {
        console.log(error);
        res.status(500).json({
            message:"Internal server error"
        })
    }
}