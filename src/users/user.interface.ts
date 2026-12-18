export interface IUser {
    _id: string,
    name: string,
    email: string,
    status?: string,
    sessionVersion?: number,
    role: {
        _id: string,
        name: string,
    },
    permissions?: {
        _id: string,
        name: string,
        path: string,
        method: string,
        module: string
    }[]
}
